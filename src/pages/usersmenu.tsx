import { CustomerThemeSwitch } from '@/components/CustomerThemeSwitch';
import { useConfirmLogout } from '@/hooks/use-confirm-logout';
import { addressLabels, addressErrors, formatAddress, loadAddress } from "@/lib/deliveryAddress";
import type { AddressParts } from "@/lib/deliveryAddress";
import { IncludedSelectionModal, IncludedChoices, hasIncludedChoices, includedKey, type IncludedChoice, type IncludedConfig } from "@/components/included-menu-selections";
import "../components/customer-nav.css";
import "./usersmenu.css";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  type ReactNode,
  type CSSProperties,
} from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { SkeletonProductCard } from "@/components/ui/skeleton";
import { api, authApi, resolveAssetUrl } from "../lib/api";
import {
  fetchGeneralSettings,
  GENERAL_SETTINGS_DEFAULTS,
  formatCurrencyAmount,
  formatInSettingsTimezone,
} from "../lib/restaurantSettings";
import { useAuth } from "../context/authcontext";
import { useViewport } from "@/hooks/use-tablet";
import { cartFitsInventory, getEffectiveMaxQuantity } from "../lib/orderQuantity";
import { useEventInvalidation } from "@/hooks/use-event-invalidation";
import { ProductImage } from "@/components/ProductImage";

/**
 * ── BACKEND / API NOTES ──
 * 1. GET /products?item_type=menu_item returns: id/product_id, name/product_name, price, category,
 *    image, availability_status, and one stock field (available_servings, remainingStock, mainStock
 *    or stock). Optional `description` is shown on the card.
 * 1b. Optional nutrition: calories, protein, carbs, fat (numbers) and serving_size (string), either
 *    flat on the row or inside a nested `nutrition` object. Nothing is shown if the backend sends none.
 * 2. Stock is enforced client-side: stock <= 0 always means unavailable.
 * 3. A pending PayMongo checkout is stored locally only long enough to survive the hosted redirect.
 *    The backend treats every restored value as untrusted and revalidates the customer, cart and amount.
 * 4. Payment returns use `?payment=success` or `?payment=cancelled`; the checkout ID is restored locally.
 * 5. Font: Poppins is loaded globally. Do not add a per-page <link> tag.
 */

// ── Design tokens (match the landing page: warm black, brand yellow, brand red) ──
// Yellow is the brand/action colour. Green/red/amber are used ONLY for status.
const C = {
  bg: "var(--customer-page, #140f0c)",
  surface: "var(--customer-panel, #211914)",
  surfaceAlt: "var(--customer-raised, #30251e)",
  border: "var(--customer-border, rgba(255,255,255,0.09))",
  borderStrong: "var(--customer-border, rgba(255,255,255,0.20))",
  text: "var(--customer-ink, #fff4e6)",
  muted: "var(--customer-muted, #d1beb0)",
  faint: "var(--customer-muted, #b09e90)",
  primary: "var(--customer-gold-text, #ecc17f)",
  onPrimary: "var(--customer-on-accent, #1a1200)",
  red: "#dc0000",
  success: "var(--customer-success, #4ade80)",
  danger: "var(--customer-danger, #f87171)",
  warning: "#fbbf24",
};
const FONT = "'Poppins', sans-serif";
const SP = { type: "spring" as const, stiffness: 340, damping: 30 };
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// ── Types ──────────────────────────────────────────────────────────────────
interface Nutrition {
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  servingSize?: string;
}
interface InventoryMenuRow {
  included_category_key?: string | null;
  ingredients?: { product_id: number; quantity_required: number; stock: number }[];
  included_selection_kind?: 'drinks' | 'sauces' | null;
  customizations?: IncludedConfig;
  product_id?: number;
  id?: number;
  item_type?: string;
  requires_sauce?: boolean;
  product_name?: string;
  name?: string;
  description?: string | null;
  price?: number | string;
  category?: string;
  image?: string | null;
  mainStock?: number | string;
  stock?: number | string;
  remainingStock?: number | string;
  available_servings?: number | string | null;
  availability_status?: string;
  available?: boolean | number;
  calories?: number | string | null;
  protein?: number | string | null;
  carbs?: number | string | null;
  fat?: number | string | null;
  serving_size?: string | null;
  nutrition?: Record<string, unknown> | null;
}
interface Recipe {
  includedCategoryKey?: string | null;
  ingredients: { product_id: number; quantity_required: number; stock: number }[];
  includedKind?: 'drinks' | 'sauces' | null;
  customizations?: IncludedConfig;
  id: number;
  name: string;
  description: string;
  image: string;
  price: number;
  stock: number;
  category: string;
  available: boolean;
  nutrition: Nutrition | null;
  requiresSauce?: boolean;
}
interface MenuCategoryRecord {
  name: string;
  display_order?: number;
  is_active?: boolean | number;
  system_key?: string | null;
}
interface CartItem {
  lineId?: number;
  includedSelections?: IncludedChoice[];
  recipe: Recipe;
  quantity: number;
  selectedFlavorProductId?: number;
}
interface CustomerOrder {
  id: number;
  orderNumber: string;
  total: number;
  createdAt: string;
  orderType: string;
  rawStatus: string;
  trackingStatus: string;
  paymentReference: string | null;
  paymentStatus: string | null;
  paymentMethod: string;
  items: { name: string; quantity: number; price?: number; selectedFlavorName?: string; includedSelections?: IncludedChoice[] }[];
  subtotal?: number; discountAmount?: number; taxAmount?: number; serviceChargeAmount?: number;
  delivery?: DeliveryQuote | null;
  handoverTimestamp?: string | null;
  riderName?: string | null;
}
interface PaymentSessionState {
  checkoutSessionId: string;
  checkoutUrl: string | null;
  status: string;
  paid: boolean;
  paymentReference: string | null;
}
interface PendingPayMongoCheckout {
  customerUserId: number;
  checkoutRequestId: string;
  checkoutSessionId: string | null;
  checkoutUrl: string | null;
  cart: CartItem[];
  createdAt: number;
}
interface BillingSettings {
  taxRate: number;
  serviceCharge: number;
}
interface StoreStatusSettings {
  weekdayOpenTime: string;
  weekdayCloseTime: string;
  weekendOpenTime: string;
  weekendCloseTime: string;
  storeStatusMode: "auto" | "manual_open" | "manual_closed";
  timezone: string;
}

type PaymentMethodType = "gcash" | "cash";
type VerifyResult = {
  paid: boolean;
  status: string;
  paymentReference: string | null;
};

const PENDING_PAYMONGO_TTL_MS = 24 * 60 * 60 * 1000;
const pendingPayMongoKey = (customerUserId: number) =>
  `the-crunch:paymongo-checkout:${customerUserId}`;

function cartPaymentFingerprint(cart: CartItem[]) {
  return cart
    .map((item) => `${Number(item.recipe.id)}:${Number(item.quantity)}:${item.selectedFlavorProductId ?? ""}:${includedKey(item.includedSelections)}`)
    .sort()
    .join("|");
}

function readPendingPayMongoCheckout(
  customerUserId: number,
): PendingPayMongoCheckout | null {
  if (typeof window === "undefined" || customerUserId <= 0) return null;
  try {
    const raw = window.localStorage.getItem(pendingPayMongoKey(customerUserId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingPayMongoCheckout>;
    const validCart =
      Array.isArray(parsed.cart) &&
      parsed.cart.every(
        (item) =>
          Number.isSafeInteger(Number(item?.recipe?.id)) &&
          Number(item.recipe.id) > 0 &&
          Number.isFinite(Number(item?.recipe?.price)) &&
          Number.isSafeInteger(Number(item?.quantity)) &&
          Number(item.quantity) > 0,
      );
    if (
      Number(parsed.customerUserId) !== customerUserId ||
      !validCart ||
      !parsed.checkoutRequestId ||
      !Number.isFinite(Number(parsed.createdAt)) ||
      Date.now() - Number(parsed.createdAt) > PENDING_PAYMONGO_TTL_MS
    ) {
      window.localStorage.removeItem(pendingPayMongoKey(customerUserId));
      return null;
    }
    return parsed as PendingPayMongoCheckout;
  } catch {
    return null;
  }
}

function writePendingPayMongoCheckout(value: PendingPayMongoCheckout) {
  try {
    window.localStorage.setItem(
      pendingPayMongoKey(value.customerUserId),
      JSON.stringify(value),
    );
    return true;
  } catch {
    return false;
  }
}

function removePendingPayMongoCheckout(customerUserId: number) {
  try {
    window.localStorage.removeItem(pendingPayMongoKey(customerUserId));
  } catch {
    // Storage cleanup is best-effort; the record also expires after 24 hours.
  }
}

function newCheckoutRequestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (digit) =>
    (
      Number(digit) ^
      (crypto.getRandomValues(new Uint8Array(1))[0] &
        (15 >> (Number(digit) / 4)))
    ).toString(16),
  );
}

// ── Constants ──────────────────────────────────────────────────────────────
const LOW_STOCK_THRESHOLD = 5;
const PLACEHOLDER_IMG = "/images/menu-placeholder.jpg";
const DEFAULT_BILLING: BillingSettings = { taxRate: 0, serviceCharge: 0 };
const DEFAULT_STORE: StoreStatusSettings = {
  weekdayOpenTime: "10:00",
  weekdayCloseTime: "22:00",
  weekendOpenTime: "11:00",
  weekendCloseTime: "20:30",
  storeStatusMode: "auto",
  timezone: "Asia/Manila",
};


const HOME_PATH = "/";
const NAV_LINKS = [
  { label: "Home", path: HOME_PATH },
  { label: "Menu", path: "/usersmenu" },
];
const CASH_TERMS =
  "By selecting Cash as your payment method, you agree that your order will not be processed immediately and will only be prepared once full payment is made onsite. You are responsible for completing payment at the store. Delays in payment may result in longer waiting times or possible cancellation of your order. The store reserves the right to refuse or cancel orders that are not paid within a reasonable time.";
const STORE_CLOSED_MESSAGE =
  "The store is currently closed. Please come back during business hours.";
const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
};

// SVG inner markup for icons.
const D = {
  history: `<polyline points="12 8 12 12 14 14"/><path d="M3.05 11a9 9 0 1 0 .5-4.5"/><polyline points="1 4 3 6 5 4"/>`,
  chevron: `<polyline points="6 9 12 15 18 9"/>`,
  clipboard: `<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/>`,
  bag: `<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>`,
  scooter: `<circle cx="5.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8 17.5h7"/><path d="M15 5h2l2 5H9l1-5h3"/>`,
  external: `<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>`,
  cash: `<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/>`,
  phone: `<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>`,
  shield: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>`,
  check: `<polyline points="20 6 9 17 4 12"/>`,
  close: `<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`,
};

// ── Helpers ────────────────────────────────────────────────────────────────
const formatPHP = (v: number) => formatCurrencyAmount(v);
const isCustomerUser = (role?: string | null) =>
  ["customer", "costumer"].includes(
    String(role ?? "")
      .trim()
      .toLowerCase(),
  );
const normalizeName = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase();
const isUnavailable = (v: unknown) =>
  ["unavailable", "out of stock", "hidden", "not configured"].includes(
    normalizeName(v),
  );

const normalizeCategory = (v: unknown): string => {
  return String(v ?? "").trim();
};

// Sauce options in the protected Chicken Flavors category are selection-only
// labels, not products customers can purchase as independent menu items.
// Match the stable system key (plus exact legacy names), NOT the generic
// "Sauces" label: separately sellable extra sauces must remain visible.
const isSelectionOnlySauceCategory = (
  value: unknown,
  categories: MenuCategoryRecord[],
): boolean => {
  const name = normalizeName(value);
  if (["chicken flavors", "chicken flavor", "chicken_flavors"].includes(name)) {
    return true;
  }
  return categories.some(
    (category) =>
      normalizeName(category.system_key) === "chicken_flavors" &&
      normalizeName(category.name) === name,
  );
};

function getVisibleCategories(
  recipes: Recipe[],
  configuredCategories: MenuCategoryRecord[],
): string[] {
  const productCategories = new Map<string, string>();
  for (const recipe of recipes) {
    const name = normalizeCategory(recipe.category);
    productCategories.set(normalizeName(name), name);
  }

  const ordered: string[] = [];
  const seen = new Set<string>();
  const addIfUsed = (value: unknown) => {
    const key = normalizeName(value);
    const actualName = productCategories.get(key);
    if (!actualName || seen.has(key)) return;
    seen.add(key);
    ordered.push(actualName);
  };

  configuredCategories
    .filter(
      (category) => category.is_active === true || category.is_active === 1,
    )
    .sort(
      (a, b) =>
        Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
        a.name.localeCompare(b.name),
    )
    .forEach((category) => addIfUsed(category.name));
  [...productCategories.values()]
    .sort((a, b) => a.localeCompare(b))
    .forEach(addIfUsed);

  return ["All", ...ordered];
}

// "HH:mm" -> minutes since midnight (null if invalid).
const parseTimeMins = (v: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(v || "").trim());
  if (!m) return null;
  const h = Number(m[1]),
    min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
};

// Weekday/weekend hours for the store timezone.
const getTodayHours = (s: StoreStatusSettings, now = new Date()) => {
  const tz = s.timezone || "Asia/Manila";
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
  }).format(now);
  const weekend = weekday === "Sat" || weekday === "Sun";
  return {
    tz,
    open: weekend ? s.weekendOpenTime : s.weekdayOpenTime,
    close: weekend ? s.weekendCloseTime : s.weekdayCloseTime,
  };
};

const getStoreOpen = (s: StoreStatusSettings, now = new Date()) => {
  if (s.storeStatusMode === "manual_open") return true;
  if (s.storeStatusMode === "manual_closed") return false;
  const { tz, open, close } = getTodayHours(s, now);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const cur =
    (Number(parts.find((p) => p.type === "hour")?.value || 0) % 24) * 60 +
    Number(parts.find((p) => p.type === "minute")?.value || 0);
  const o = parseTimeMins(open),
    c = parseTimeMins(close);
  if (o === null || c === null) return false;
  return c <= o ? cur >= o || cur < c : cur >= o && cur < c; // handles closing after midnight
};

const getHoursLabel = (s: StoreStatusSettings, now = new Date()) => {
  if (s.storeStatusMode === "manual_open") return "Open (manual)";
  if (s.storeStatusMode === "manual_closed") return "Closed (manual)";
  const { open, close } = getTodayHours(s, now);
  return `Today ${open} to ${close}`;
};

const calcBilling = (sub: number, s: BillingSettings) => {
  const subtotal = Number(sub || 0),
    taxAmount = Math.round((subtotal - subtotal / (1 + s.taxRate / 100) + Number.EPSILON) * 100) / 100,
    serviceChargeAmount = 0;
  return {
    subtotal,
    taxAmount,
    serviceChargeAmount,
    grandTotal: subtotal,
  };
};
type Billing = ReturnType<typeof calcBilling>;

const optNum = (v: unknown) => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

// Accepts flat fields or a nested `nutrition` object. Returns null when the backend sent nothing.
function mapNutrition(row: InventoryMenuRow): Nutrition | null {
  const n = (row.nutrition ?? {}) as Record<string, unknown>;
  const out: Nutrition = {
    calories: optNum(row.calories ?? n.calories),
    protein: optNum(row.protein ?? n.protein),
    carbs: optNum(row.carbs ?? n.carbs),
    fat: optNum(row.fat ?? n.fat),
    servingSize:
      String(
        row.serving_size ?? n.serving_size ?? n.servingSize ?? "",
      ).trim() || undefined,
  };
  return Object.values(out).some((v) => v !== undefined) ? out : null;
}

// Converts raw /products rows into menu items. Duplicate names: highest id wins. Stock <= 0 = unavailable.
function mapMenuRows(rows: InventoryMenuRow[]): Recipe[] {
  const rowId = (r: InventoryMenuRow) => Number(r.product_id ?? r.id ?? 0);
  const deduped = new Map<string, InventoryMenuRow>();
  for (const row of rows ?? []) {
    if (normalizeName(row.item_type ?? "menu_item") !== "menu_item") continue;
    if (normalizeName(row.availability_status) === "hidden") continue;
    const key = normalizeName(row.product_name ?? row.name);
    const prev = deduped.get(key);
    if (key && (!prev || rowId(row) > rowId(prev))) deduped.set(key, row);
  }
  return Array.from(deduped.values()).map((row) => {
    const id = rowId(row);
    const stock = Math.max(
      0,
      Math.floor(
        Number(
          row.available_servings ??
            row.remainingStock ??
            row.mainStock ??
            row.stock ??
            0,
        ),
      ) || 0,
    );
    const hasFlag = row.available !== undefined && row.available !== null;
    const flagOk = hasFlag
      ? row.available === true || row.available === 1
      : !isUnavailable(row.availability_status);
    const rawImage = String(row.image ?? "").trim();
    const resolvedImg = rawImage ? resolveAssetUrl(rawImage) : PLACEHOLDER_IMG;
    // Debug: log actual API image values for duplicate investigation
    if (import.meta.env.DEV && rawImage) {
      console.log("[usersmenu:mapMenuRows]", {
        id,
        name: row.product_name ?? row.name,
        rawImage,
        resolvedImg,
      });
    }
    return {
      id,
      stock,
      name: String(row.product_name ?? row.name ?? `Product #${id}`),
      description: String(row.description ?? "").trim(),
      price: Number(row.price ?? 0),
      category: normalizeCategory(row.category),
      image: resolvedImg,
      available: stock > 0 && flagOk,
      nutrition: mapNutrition(row),
      requiresSauce: false,
      customizations: row.customizations,
      includedKind: row.included_selection_kind,
      includedCategoryKey: row.included_category_key,
      ingredients: (row.ingredients || []).map((ingredient) => ({ product_id: Number(ingredient.product_id), quantity_required: Number(ingredient.quantity_required), stock: Number(ingredient.stock) })),
    };
  });
}

// ── Shared UI pieces ───────────────────────────────────────────────────────
const Icon = ({
  d,
  size = 18,
  sw = "1.8",
}: {
  d: string;
  size?: number;
  sw?: string;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={sw}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    dangerouslySetInnerHTML={{ __html: d }}
  />
);

// One button for the whole page. primary = yellow, secondary = outlined, ghost = text, danger = red text.
type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
const BTN: Record<BtnVariant, CSSProperties> = {
  primary: {
    background: "linear-gradient(165deg,var(--customer-raised, #382a20),var(--customer-panel, #1b1511))",
    color: C.text,
    border: "1px solid #906f50",
  },
  secondary: {
    background: "transparent",
    color: C.text,
    border: `1px solid ${C.borderStrong}`,
  },
  ghost: {
    background: "transparent",
    color: C.muted,
    border: "1px solid transparent",
  },
  danger: {
    background: "transparent",
    color: C.danger,
    border: `1px solid ${C.border}`,
  },
};
function Button({
  variant = "secondary",
  full,
  small,
  disabled,
  onClick,
  children,
  href,
  ariaLabel,
}: {
  variant?: BtnVariant;
  full?: boolean;
  small?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
  href?: string;
  ariaLabel?: string;
}) {
  const style: CSSProperties = {
    ...BTN[variant],
    fontFamily: FONT,
    fontSize: small ? 12.5 : 14,
    fontWeight: 600,
    padding: small ? "8px 14px" : "12px 20px",
    borderRadius: 8,
    minHeight: 44,
    maxWidth: "100%",
    width: full ? "100%" : undefined,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    textDecoration: "none",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.45 : 1,
    whiteSpace: "normal",
  };
  if (href)
    return (
      <a className="menu-action" href={href} target="_blank" rel="noopener noreferrer" style={style}>
        {children}
      </a>
    );
  return (
    <motion.button
      type="button"
      className="menu-action"
      aria-label={ariaLabel}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      whileHover={disabled ? {} : { y: -1 }}
      whileTap={disabled ? {} : { scale: 0.97 }}
      transition={SP}
      style={style}
    >
      {children}
    </motion.button>
  );
}

const CloseButton = ({
  onClick,
  label,
}: {
  onClick: () => void;
  label: string;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileTap={{ scale: 0.92 }}
    transition={SP}
    aria-label={label}
    style={{
      width: 36,
      height: 36,
      borderRadius: 8,
      background: "transparent",
      border: `1px solid ${C.border}`,
      color: C.muted,
      cursor: "pointer",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    }}
  >
    <Icon d={D.close} size={16} />
  </motion.button>
);

// Small status label. `tone` picks a status colour.
const Badge = ({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "danger" | "warning";
}) => {
  const color = {
    neutral: C.muted,
    success: C.success,
    danger: C.danger,
    warning: C.warning,
  }[tone];
  return (
    <span
      style={{
        fontSize: 11.5,
        fontWeight: 600,
        padding: "3px 10px",
        borderRadius: 6,
        color,
        border: `1px solid ${C.border}`,
        background: C.surfaceAlt,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
};

// Image with one safe fallback (no error loop). `fill` makes it cover its parent.
function Img({
  src,
  alt = "",
  size,
  ratio,
  fill,
}: {
  src: string;
  alt?: string;
  size?: number;
  ratio?: string;
  fill?: boolean;
}) {
  return (
    <div
      style={{
        width: size ?? "100%",
        height: fill ? "100%" : size,
        aspectRatio: ratio,
        borderRadius: fill ? 0 : 8,
        overflow: "hidden",
        flexShrink: 0,
        background: C.surfaceAlt,
      }}
    >
      <ProductImage
        src={src}
        fallbackSrc={PLACEHOLDER_IMG}
        alt={alt}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: "block",
        }}
      />
    </div>
  );
}

// Closes a modal or drawer on Escape.
function useEscape(onClose: () => void) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [onClose]);
}

function Modal({
  onClose,
  width = 480,
  children,
  ariaLabel,
}: {
  onClose: () => void;
  width?: number;
  children: ReactNode;
  ariaLabel?: string;
}) {
  useEscape(onClose);
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 600,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        overflowY: "auto",
        background: "rgba(0,0,0,0.7)",
        backdropFilter: "blur(6px)",
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.22, ease: EASE }}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: `min(${width}px,100%)`,
          maxHeight: "calc(100dvh - 40px)",
          overflowY: "auto",
          background: C.surface,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
        }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

function Drawer({
  title,
  subtitle,
  width,
  onClose,
  actions,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  width: number;
  onClose: () => void;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { isMobile, isPhone } = useViewport();
  useEscape(onClose);
  const padX = isPhone ? 16 : 24;
  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.6)",
          zIndex: 300,
          backdropFilter: "blur(4px)",
        }}
      />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ duration: 0.3, ease: EASE }}
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: isMobile ? "100vw" : `min(${width}px,100vw)`,
          background: C.surface,
          zIndex: 310,
          display: "flex",
          flexDirection: "column",
          borderLeft: `1px solid ${C.border}`,
        }}
      >
        <div
          style={{
            padding: `${isPhone ? 18 : 22}px ${padX}px`,
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div>
            <h2
              style={{
                fontSize: 18,
                fontWeight: 600,
                color: C.text,
                margin: 0,
              }}
            >
              {title}
            </h2>
            {subtitle && (
              <p style={{ fontSize: 12.5, color: C.faint, margin: "3px 0 0" }}>
                {subtitle}
              </p>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {actions}
            <CloseButton
              onClick={onClose}
              label={`Close ${title.toLowerCase()}`}
            />
          </div>
        </div>
        <div
          style={{ flex: 1, overflowY: "auto", padding: `8px ${padX}px 24px` }}
        >
          {children}
        </div>
        {footer && (
          <div
            style={{
              padding: `18px ${padX}px 26px`,
              borderTop: `1px solid ${C.border}`,
            }}
          >
            {footer}
          </div>
        )}
      </motion.aside>
    </>
  );
}

// Brand name with everything after the first word in yellow ("The" white, "Crunch" yellow).
function BrandName({ name }: { name: string }) {
  const [first, ...rest] = String(name || "").split(" ");
  return (
    <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.01em" }}>
      {rest.length ? (
        <>
          <span style={{ color: C.text }}>{first} </span>
          <span style={{ color: C.primary }}>{rest.join(" ")}</span>
        </>
      ) : (
        <span style={{ color: C.primary }}>{first}</span>
      )}
    </span>
  );
}

const stepBtn: CSSProperties = {
  width: 34,
  height: 34,
  background: "none",
  border: "none",
  color: C.text,
  fontSize: 16,
  fontFamily: FONT,
  cursor: "pointer",
};

// +/- quantity control used on cards and in the cart.
function Stepper({
  qty,
  max,
  name,
  accent,
  onChange,
}: {
  qty: number;
  max: number;
  name: string;
  accent?: boolean;
  onChange: (d: number) => void;
}) {
  const atMax = qty >= max;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        border: `1px solid ${accent ? C.primary : C.border}`,
        borderRadius: 8,
      }}
    >
      <button
        type="button"
        onClick={() => onChange(-1)}
        aria-label={`Decrease ${name}`}
        style={stepBtn}
      >
        -
      </button>
      <span
        style={{
          minWidth: 28,
          textAlign: "center",
          fontSize: 13.5,
          fontWeight: 600,
          color: C.text,
        }}
      >
        {qty}
      </span>
      <button
        type="button"
        onClick={() => onChange(1)}
        disabled={atMax}
        aria-label={`Increase ${name}`}
        style={{
          ...stepBtn,
          opacity: atMax ? 0.35 : 1,
          cursor: atMax ? "not-allowed" : "pointer",
        }}
      >
        +
      </button>
    </div>
  );
}

// ── Product card (landscape: image left, name / price / nutrition right) ──
function ProductCard({
  recipe,
  index,
  cartQty,
  highlighted,
  stockWarning,
  onAdd,
  onChangeQty,
}: {
  recipe: Recipe;
  index: number;
  cartQty: number;
  highlighted: boolean;
  stockWarning: boolean;
  onAdd: () => void;
  onChangeQty: (delta: number) => void;
}) {
  const { isPhone } = useViewport();
  const n = recipe.nutrition;
  const lowStock = recipe.available && recipe.stock <= LOW_STOCK_THRESHOLD;
  const facts = (
    n
      ? [
          ["Calories", n.calories, "kcal"],
          ["Protein", n.protein, "g"],
          ["Carbs", n.carbs, "g"],
          ["Fat", n.fat, "g"],
        ]
      : []
  ).filter((f) => f[1] !== undefined) as [string, number, string][];

  return (
    <motion.article className="menu-dish"
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{
        opacity: recipe.available ? 1 : 0.65,
        y: 0,
        transition: {
          duration: 0.45,
          ease: EASE,
          delay: Math.min(index, 5) * 0.025,
        },
      }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.2 } }}
      whileHover={recipe.available ? { y: -3 } : undefined}
      style={{
        display: "flex",
        background: C.surface,
        border: `1px solid ${highlighted ? C.primary : C.border}`,
        borderRadius: 14,
        overflow: "hidden",
        flexDirection: "column",
        minWidth: 0,
        overflowWrap: "anywhere",
        transition: "border-color .3s",
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "1.8",
          flexShrink: 0,
        }}
      >
        <div style={{ position: "absolute", inset: 0 }}>
          <Img fill src={recipe.image} alt={recipe.name} />
        </div>
        {!recipe.available && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(0,0,0,0.6)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Badge tone="danger">Out of stock</Badge>
          </div>
        )}
      </div>

      <div
        style={{
          flex: 1,
          minWidth: 0,
          padding: isPhone ? "16px" : "20px",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: C.primary,
          }}
        >
          {recipe.category}
        </span>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            flexWrap: "wrap",
            gap: "4px 12px",
          }}
        >
          <h2
            style={{
              fontSize: isPhone ? 15 : 17,
              fontWeight: 600,
              color: C.text,
              margin: 0,
              lineHeight: 1.3,
            }}
          >
            {recipe.name}
          </h2>
          <span
            style={{
              fontSize: isPhone ? 16 : 19,
              fontWeight: 700,
              color: recipe.available ? C.primary : C.faint,
              letterSpacing: "-0.02em",
              whiteSpace: "nowrap",
            }}
          >
            {formatPHP(recipe.price)}
            {Object.entries(recipe.customizations || {}).filter(([key, rule]) => key.startsWith('category:') && rule?.enabled && rule.includedQuantity > 0).map(([key, rule]) => <span key={key} className={`mt-1 block text-xs ${key === 'sauces' || rule?.sauce ? 'text-orange-700 dark:text-orange-300' : key === 'drinks' || rule?.beverage ? 'text-blue-700 dark:text-blue-300' : 'text-purple-700 dark:text-purple-300'}`}>{rule?.includedQuantity} {rule?.label || (key === 'drinks' ? 'Beverage' : 'Sauce')} Included</span>)}
          </span>
        </div>
        {recipe.description && !isPhone && (
          <p
            style={{
              fontSize: 12.5,
              color: C.muted,
              lineHeight: 1.55,
              margin: 0,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {recipe.description}
          </p>
        )}
        {facts.length > 0 && (
          <div style={{ marginTop: 4 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {facts.map(([label, value, unit]) => (
                <div
                  key={label}
                  style={{
                    background: C.surfaceAlt,
                    border: `1px solid ${C.border}`,
                    borderRadius: 8,
                    padding: "5px 10px",
                    minWidth: 58,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>
                    {value}
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 500,
                        color: C.muted,
                      }}
                    >
                      {" "}
                      {unit}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: C.faint,
                      letterSpacing: "0.04em",
                    }}
                  >
                    {label}
                  </div>
                </div>
              ))}
            </div>
            {n?.servingSize && (
              <span
                style={{
                  display: "block",
                  fontSize: 11,
                  color: C.faint,
                  marginTop: 5,
                }}
              >
                Per {n.servingSize}
              </span>
            )}
          </div>
        )}
        {lowStock && (
          <span style={{ fontSize: 12, color: C.warning, fontWeight: 500 }}>
            Only {recipe.stock} left
          </span>
        )}
        {stockWarning && (
          <span style={{ fontSize: 12, color: C.danger, fontWeight: 500 }}>
            Only {recipe.stock} in stock. You can't add more.
          </span>
        )}

        <div
          style={{
            marginTop: "auto",
            paddingTop: 10,
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          {!recipe.available ? (
            <Button small disabled>
              Unavailable
            </Button>
          ) : cartQty > 0 ? (
            <Stepper
              accent
              qty={cartQty}
              max={getEffectiveMaxQuantity(recipe.stock)}
              name={recipe.name}
              onChange={onChangeQty}
            />
          ) : (
            <Button variant="primary" small onClick={onAdd}>
              <Icon d={D.bag} size={15} /> Add to order
            </Button>
          )}
        </div>
      </div>
    </motion.article>
  );
}

// ── Payment method selector ────────────────────────────────────────────────
function PaymentMethodSelector({
  selected,
  onChange,
  disabled,
}: {
  selected: PaymentMethodType;
  onChange: (m: PaymentMethodType) => void;
  disabled?: boolean;
}) {
  const methods = [
    {
      id: "gcash" as const,
      label: "Pay Online",
      sub: "Delivery ? pay after quotation",
      d: D.phone,
    },
    { id: "cash" as const, label: "Pay Onsite", sub: "Pickup ? pay at the store", d: D.cash },
  ];
  return (
    <div
      style={{
        marginBottom: 16,
        opacity: disabled ? 0.5 : 1,
        pointerEvents: disabled ? "none" : "auto",
      }}
    >
      <p
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: C.text,
          margin: "0 0 10px",
        }}
      >
        Payment method
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {methods.map((m) => {
          const active = selected === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onChange(m.id)}
              aria-pressed={active}
              style={{
                background: active ? C.surfaceAlt : "transparent",
                border: `1px solid ${active ? C.primary : C.border}`,
                borderRadius: 8,
                padding: 12,
                cursor: "pointer",
                fontFamily: FONT,
                textAlign: "left",
                display: "flex",
                alignItems: "center",
                gap: 10,
                color: active ? C.text : C.muted,
              }}
            >
              <Icon d={m.d} size={18} />
              <span>
                <span
                  style={{ display: "block", fontSize: 13.5, fontWeight: 600 }}
                >
                  {m.label}
                </span>
                <span
                  style={{ display: "block", fontSize: 11.5, color: C.faint }}
                >
                  {m.sub}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {selected === "cash" && (
        <p
          style={{
            fontSize: 12,
            color: C.muted,
            lineHeight: 1.6,
            margin: "10px 0 0",
          }}
        >
          Your order is prepared only after full payment is received at the
          store.
        </p>
      )}
    </div>
  );
}

// ── Modals ─────────────────────────────────────────────────────────────────
function CashTermsModal({
  onAccept,
  onDecline,
}: {
  onAccept: () => void;
  onDecline: () => void;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <Modal onClose={onDecline}>
      <div style={{ padding: 26 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ color: C.primary, display: "flex" }}>
              <Icon d={D.shield} size={22} />
            </span>
            <h3
              style={{
                fontSize: 18,
                fontWeight: 600,
                color: C.text,
                margin: 0,
              }}
            >
              Cash payment terms
            </h3>
          </div>
          <CloseButton onClick={onDecline} label="Close" />
        </div>
        <p
          style={{
            fontSize: 13,
            color: C.muted,
            lineHeight: 1.75,
            margin: "0 0 20px",
            padding: 16,
            background: C.surfaceAlt,
            border: `1px solid ${C.border}`,
            borderRadius: 10,
          }}
        >
          {CASH_TERMS}
        </p>
        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            cursor: "pointer",
            marginBottom: 22,
          }}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            style={{
              width: 18,
              height: 18,
              marginTop: 2,
              accentColor: C.primary,
              cursor: "pointer",
            }}
          />
          <span style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
            I have read and agree to the cash payment terms.
          </span>
        </label>
        <div style={{ display: "flex", gap: 10 }}>
          <Button full onClick={onDecline}>
            Cancel
          </Button>
          <Button full variant="primary" disabled={!checked} onClick={onAccept}>
            Agree and place order
          </Button>
        </div>
      </div>
    </Modal>
  );
}


function LoginRequiredModal({
  onLogin,
  onSignUp,
  onContinueShopping,
}: {
  onLogin: () => void;
  onSignUp: () => void;
  onContinueShopping: () => void;
}) {
  return (
    <Modal onClose={onContinueShopping} width={420}>
      <div style={{ padding: 28, textAlign: "center" }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 8,
            border: `1px solid ${C.borderStrong}`,
            color: C.warning,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            margin: "0 auto 16px",
          }}
        >
          <Icon d={D.shield} size={24} />
        </div>
        <h3
          style={{
            fontSize: 18,
            fontWeight: 600,
            color: C.text,
            margin: "0 0 8px",
          }}
        >
          Sign in to place your order
        </h3>
        <p
          style={{
            fontSize: 13.5,
            color: C.muted,
            lineHeight: 1.7,
            margin: "0 0 24px",
          }}
        >
          Your cart is saved. Please log in or sign up to complete checkout.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Button full variant="primary" onClick={onLogin}>
            Log In
          </Button>
          <Button full variant="secondary" onClick={onSignUp}>
            Sign Up
          </Button>
          <Button full variant="ghost" onClick={onContinueShopping}>
            Continue Shopping
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function OrderPlacedModal({
  orderNumber,
  cash,
  onClose,
}: {
  orderNumber: string | null;
  cash: boolean;
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} width={400}>
      <div style={{ padding: "36px 28px 28px", textAlign: "center" }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 8,
            border: `1px solid ${C.borderStrong}`,
            color: C.success,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            margin: "0 auto 18px",
          }}
        >
          <Icon d={D.check} size={24} sw="2" />
        </div>
        <h2
          style={{
            fontSize: 20,
            fontWeight: 600,
            color: C.text,
            margin: "0 0 8px",
          }}
        >
          Order placed
        </h2>
        <p
          style={{
            fontSize: 13.5,
            color: C.muted,
            lineHeight: 1.7,
            margin: "0 0 24px",
          }}
        >
          {orderNumber && (
            <>
              Your pickup number is{" "}
              <strong style={{ color: C.primary }}>{orderNumber}</strong>.<br />
            </>
          )}
          {cash
            ? "We'll start preparing your order once you pay at the store."
            : "We'll start preparing your order now."}
        </p>
        <Button full variant="primary" onClick={onClose}>
          Back to menu
        </Button>
      </div>
    </Modal>
  );
}

// ── Order tracking and history ─────────────────────────────────────────────
function deliveryLabel(order: CustomerOrder): string {
  if (!order.delivery || ['Cancelled','Refunded'].includes(order.trackingStatus)) return order.trackingStatus;
  if (order.delivery.deliveredAt && order.trackingStatus === 'Completed') return 'Delivered';
  if (order.handoverTimestamp) return 'Out for Delivery';
  if (order.paymentStatus !== 'Paid') return order.delivery.fee == null ? 'Checking your delivery fee' : 'Waiting for Payment';
  if (['Ready', 'Ready for Pickup'].includes(order.trackingStatus)) return 'Ready for Rider';
  if (order.trackingStatus === 'Awaiting Cashier Review') return 'Payment Confirmed';
  return ['Queued', 'Preparing'].includes(order.trackingStatus) ? 'Preparing Your Order' : order.trackingStatus;
}
function riderLink(url?: string | null, provider = 'Grab'): string | null {
  if (!url) return null;
  try { const parsed = new URL(url); return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && (provider === 'Foodpanda' ? ['foodpanda.ph','foodpanda.com'].some(domain => parsed.hostname.toLowerCase() === domain || parsed.hostname.toLowerCase().endsWith('.' + domain)) : ['express.grab.com','r.grab.com'].includes(parsed.hostname.toLowerCase())) ? url : null; } catch {return null;}
}
interface DeliveryQuote {
  processedAt?: string | null; confirmationDeadline?: string | null; confirmationRemainingMs?: number | null; confirmationOverdue?: boolean;
  courierService?: string; riderContact?: string; bookingReference?: string;
  preferredCourier?: string;
  trackingUrl?: string | null; deliveredAt?: string | null;

  recipientName: string; recipientPhone: string; address: string; instructions?: string;
  fee: number | null; revision: number; expiresAt: string | null; locked: boolean;
  subtotal: number; discount: number; tax: number; serviceCharge: number;
}
function useTestingPaymentConfirmation() {
  const [simulated, setSimulated] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<{ simulated: boolean }>("/paymongo/mode")
      .then(mode => { if (active) setSimulated(mode.simulated); })
      .catch(() => { /* Hide the notice unless testing mode is confirmed. */ });
    return () => { active = false; };
  }, []);
  const [resolveConfirmation, setResolveConfirmation] = useState<((accepted: boolean) => void) | null>(null);
  const confirm = async () => {
    const mode = await api.get<{ simulated: boolean }>("/paymongo/mode");
    setSimulated(mode.simulated);
    if (!mode.simulated) return true;
    return new Promise<boolean>(resolve => setResolveConfirmation(() => resolve));
  };
  const finish = (accepted: boolean) => {
    resolveConfirmation?.(accepted);
    setResolveConfirmation(null);
  };
  const modal = resolveConfirmation ? <Modal onClose={() => finish(false)} width={480} ariaLabel="PayMongo Temporarily Disabled">
    <h2>PayMongo Temporarily Disabled</h2>
    <p style={{ color: C.muted, lineHeight: 1.7, margin: "16px 0 24px" }}>PayMongo is temporarily disabled due to new business registration and permit requirements. For testing purposes, you may continue using our simulated payment process. No actual payment will be charged.</p>
    <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
      <Button onClick={() => finish(false)}>Cancel</Button>
      <Button variant="primary" onClick={() => finish(true)}>Continue</Button>
    </div>
  </Modal> : null;
  const notice = simulated ? <p style={{ color: C.success, fontSize: 12.5, lineHeight: 1.6, margin: "0 0 12px" }}>PayMongo disabled — permit currently required.</p> : null;
  return { confirm, modal, notice };
}
function DeliveryPayment({ order, onRefresh }: { order: CustomerOrder; onRefresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const quote = order.delivery!;
  const testingPayment = useTestingPaymentConfirmation();
  const [testingSession, setTestingSession] = useState<string | null>(null);
  const pay = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (testingSession) {
        await api.get(`/paymongo/verify/${testingSession}`);
        await onRefresh();
        return;
      }
      if (!await testingPayment.confirm()) return;
      const result = await api.post<{ checkoutUrl?: string; orderId?: number; simulated?: boolean; checkoutSessionId: string }>('/paymongo/create-checkout', { deliveryOrderId: order.id, quoteRevision: quote.revision });
      if (result.simulated) setTestingSession(result.checkoutSessionId);
      else if (result.checkoutUrl) window.location.href = result.checkoutUrl;
      else await onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to open payment'); }
    finally { setBusy(false); }
  };
  return <div className="customer-order-next-action">
    {testingPayment.modal}
    {quote.fee == null ? <p>We are checking your delivery fee with your selected courier. We will show your quotation here when it is ready. No payment is due yet.</p> : <>
      <p>Review your payment summary before continuing.</p>
      <p>Quote valid until {quote.expiresAt ? formatInSettingsTimezone(quote.expiresAt, undefined, DATE_FORMAT) : 'Not provided'}</p>
      {testingPayment.notice}
      <Button onClick={pay} disabled={busy}>{busy ? 'Checking...' : testingSession ? 'Check Payment' : quote.locked ? 'Continue / Check Payment' : 'Review Total & Pay'}</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
function DeliveryRequestForm({ onClose, onSubmit, busy, profile, error, cart, billing, sauces }: {
  error: string | null;
  profile: { username: string; phoneNumber: string; deliveryAddress: string };
  onClose: () => void;
  onSubmit: (details: Record<string, string>) => Promise<void>;
  busy: boolean;
  cart: CartItem[];
  billing: Billing;
  sauces: { id: number; name: string }[];
}) {
  const [details, setDetails] = useState({ recipientName: profile.username, recipientPhone: profile.phoneNumber, deliveryAddress: profile.deliveryAddress, deliveryInstructions: '', preferredCourier: 'Grab' });
  const [addressParts, setAddressParts] = useState<AddressParts>(() => loadAddress(profile.deliveryAddress));
  const [addressTouched, setAddressTouched] = useState(false);
  const addressMessages = addressErrors(addressParts, true);
  const close = () => { if (!busy) onClose(); };
  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  return <Modal onClose={close} width={980} ariaLabel="Request delivery">
    <form className="delivery-checkout" aria-labelledby="delivery-checkout-title" aria-busy={busy} onSubmit={e => { e.preventDefault(); setAddressTouched(true); if (!busy && cart.length && !addressMessages.length) void onSubmit({ ...details, deliveryAddress: formatAddress(addressParts) }); }}>
      <header className="delivery-checkout-header">
        <span className="delivery-checkout-symbol"><Icon d={D.bag} size={23} /></span>
        <div><p className="delivery-checkout-eyebrow">DELIVERY CHECKOUT</p><h2 id="delivery-checkout-title">Request delivery</h2><p>Good food, delivered your way.</p></div>
      </header>
      <div className="delivery-checkout-body">
        <section className="delivery-checkout-information" aria-labelledby="delivery-information-title">
          <h3 id="delivery-information-title">Delivery information</h3>
          <p className="delivery-checkout-caption">Check your details. Changes here apply to this order only.</p>
          <div className="delivery-checkout-fields">
            {([['recipientName', 'Recipient name', 150], ['recipientPhone', 'Contact number', 40], ['deliveryInstructions', 'Delivery instructions (optional)', 1000]] as const).map(([key, label, max]) => <label key={key} className={`delivery-checkout-field ${key === 'recipientName' || key === 'recipientPhone' ? '' : 'delivery-checkout-field-wide'}`}>
              <span>{key === 'recipientPhone' && <Icon d={D.phone} size={14} />}{label}</span>
              {key === 'deliveryInstructions'
                ? <textarea rows={2} required={key !== 'deliveryInstructions'} maxLength={max} value={details[key]} autoComplete="off" onChange={e => setDetails({ ...details, [key]: e.target.value })} />
                : <input type={key === 'recipientPhone' ? 'tel' : 'text'} autoComplete={key === 'recipientPhone' ? 'tel' : 'name'} required maxLength={max} value={details[key]} onChange={e => setDetails({ ...details, [key]: e.target.value })} />}
            </label>)}
          </div>
          {profile.deliveryAddress && !loadAddress(profile.deliveryAddress).some(Boolean) && <p className="delivery-checkout-caption">Saved address: {profile.deliveryAddress}. Enter all four fields to use it for this delivery.</p>}
          <div className="delivery-checkout-fields">
            {addressLabels.map((label, index) => <label key={label} className="delivery-checkout-field"><span>{label}</span><input required maxLength={1000} value={addressParts[index]} onChange={e => { const next: AddressParts = [...addressParts]; next[index] = e.target.value; setAddressParts(next); setAddressTouched(true); }} /></label>)}
          </div>
          {addressTouched && addressMessages.map(message => <p key={message} role="alert">{message}</p>)}
          <fieldset className="delivery-checkout-couriers">
            <legend>Preferred courier</legend>
            <div className="delivery-checkout-courier-options">
              {['Grab', 'Foodpanda'].map(provider => <label key={provider} className="delivery-checkout-courier">
                <input type="radio" name="preferredCourier" value={provider} checked={details.preferredCourier === provider} onChange={e => setDetails({ ...details, preferredCourier: e.target.value })} />
                <span>{provider}</span><span className="delivery-checkout-courier-check"><Icon d={D.check} size={14} /></span>
              </label>)}
            </div>
          </fieldset>
          <div className="delivery-checkout-notice"><Icon d={D.shield} size={20} /><div>
            <p>The store arranges delivery manually with your selected provider before quoting.</p>
            <p>No payment yet. The cashier will quote the delivery fee for your approval.</p>
          </div></div>
        </section>
        <section className="delivery-checkout-order" aria-labelledby="delivery-order-title">
          <div className="delivery-checkout-order-heading"><h3 id="delivery-order-title">Your order</h3><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}</span></div>
          <p className="delivery-checkout-caption">Freshly prepared, just for you.</p>
          <ul className="delivery-checkout-items">
            {cart.map(({ recipe, quantity, includedSelections, selectedFlavorProductId, lineId }, index) => <li key={lineId ?? `${recipe.id}-${index}`} className="delivery-checkout-item">
              <ProductImage src={recipe.image} alt={recipe.name} width={60} height={60} />
              <div className="delivery-checkout-item-details"><h4>{recipe.name}</h4>
                {selectedFlavorProductId && <p>Chicken flavor: {sauces.find(sauce => sauce.id === selectedFlavorProductId)?.name || includedSelections?.find(choice => choice.product_id === selectedFlavorProductId)?.name}</p>}
                <IncludedChoices choices={includedSelections} flavorId={selectedFlavorProductId} />
                <p className="delivery-checkout-quantity">Qty {quantity}</p>
              </div>
              <strong>{formatPHP(recipe.price * quantity)}</strong>
            </li>)}
          </ul>
          {!cart.length && <p role="status">Your cart is empty. Add items before requesting delivery.</p>}
          <dl className="delivery-checkout-totals">
            <div><dt>Food subtotal</dt><dd>{formatPHP(billing.subtotal)}</dd></div>
            {billing.taxAmount > 0 && <div><dt>Included tax</dt><dd>{formatPHP(billing.taxAmount)}</dd></div>}
            <div><dt>Delivery fee</dt><dd className="delivery-checkout-pending">To be quoted</dd></div>
            <div className="delivery-checkout-total"><dt>Total after quote</dt><dd>Pending</dd></div>
          </dl>
          <p className="delivery-checkout-caption">Review and approve your quoted total before paying.</p>
        </section>
      </div>
      <footer className="delivery-checkout-footer">
        <div className="delivery-checkout-error" aria-live="polite">{error && <p role="alert">{error}</p>}</div>
        <div className="delivery-checkout-actions">
          <button className="delivery-checkout-cancel" type="button" onClick={close} disabled={busy}>Cancel</button>
          <button className="delivery-checkout-submit" type="submit" disabled={busy || !cart.length}>{busy ? 'Submitting...' : 'Submit delivery request'}</button>
        </div>
      </footer>
    </form>
  </Modal>;
}

function DeliveryReceiptConfirmation({ order, onRefresh }: { order: CustomerOrder; onRefresh: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const eligible = Boolean(order.delivery && order.paymentStatus === 'Paid' && order.handoverTimestamp && !order.delivery.deliveredAt && !['Completed', 'Cancelled', 'Refunded'].includes(order.trackingStatus));
  useEffect(() => {
    const q = order.delivery;
    if (!eligible || !q || q.confirmationOverdue || q.confirmationRemainingMs == null) return;
    // Refresh once at the server-provided deadline; no polling or browser-authoritative completion.
    const timeout = window.setTimeout(() => { void onRefresh(); }, Math.max(0, q.confirmationRemainingMs) + 1000);
    return () => window.clearTimeout(timeout);
  }, [eligible, order.delivery?.confirmationOverdue, order.delivery?.confirmationRemainingMs, onRefresh]);
  if (!eligible) return null;
  const close = () => { if (!submitting.current) setConfirming(false); };
  const confirm = async () => {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      await api.patch(`/orders/${order.id}/delivery-fulfillment`, { action: 'delivered' });
      await onRefresh();
      setConfirming(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to confirm receipt. Please try again.'); }
    finally { submitting.current = false; setBusy(false); }
  };
  return <div style={{ display: 'grid', gap: 10 }}>
    <p style={{ margin: 0, color: C.muted, fontSize: 13 }}>Your order is on its way.</p>
    <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>Courier: {order.delivery?.courierService || order.delivery?.preferredCourier || 'Grab'}{order.riderName && ` | Rider: ${order.riderName}`}{order.delivery?.riderContact && ` | Contact: ${order.delivery.riderContact}`}</p>
    {order.delivery?.confirmationOverdue && <p role="status" style={{ margin: 0, color: C.warning, fontSize: 12 }}>Confirmation overdue. Please confirm once you have received your food; the store can help if it has not arrived.</p>}
    <button type="button" onClick={() => { setError(''); setConfirming(true); }} style={{ background: C.primary, color: C.onPrimary, padding: '12px 18px', border: 0, borderRadius: 8, fontFamily: FONT, fontWeight: 600, cursor: 'pointer', justifySelf: 'start', minHeight: 44 }}>Confirm Received</button>
    {confirming && <Modal onClose={close} width={420} ariaLabel="Confirm order received">
      <div style={{ padding: 24, display: 'grid', gap: 18 }}>
        <h3 style={{ margin: 0, color: C.text, fontSize: 18 }}>Have you received your order?</h3>
        {error && <p role="alert" style={{ margin: 0, color: C.danger, fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <Button disabled={busy} onClick={close}>Not Yet</Button>
          <Button variant="primary" disabled={busy} onClick={() => void confirm()}>{busy ? 'Confirming...' : 'Yes, I Received It'}</Button>
        </div>
      </div>
    </Modal>}
  </div>;
}

function CustomerActiveOrderCard({ o, onRefresh }: { o: CustomerOrder; onRefresh: () => Promise<void> }) {
  const [expanded, setExpanded] = useState(false);
  const q = o.delivery;
  const detailsId = `customer-order-details-${o.id}`;
  const awaitingQuote = Boolean(q && q.fee == null);
  const canPay = Boolean(q && q.fee != null && o.paymentStatus !== 'Paid');
  const canConfirm = Boolean(q && o.paymentStatus === 'Paid' && o.handoverTimestamp && !q.deliveredAt && !['Completed', 'Cancelled', 'Refunded'].includes(o.trackingStatus));
  const money = (value?: number) => value == null || !Number.isFinite(value) ? 'Not provided' : formatPHP(value);
  const subtotal = q?.subtotal ?? o.subtotal;
  const breakdown = [
    ['Food subtotal', subtotal], ['Discount', q?.discount ?? o.discountAmount],
    ['Tax', q?.tax ?? o.taxAmount], ['Service charge', q?.serviceCharge ?? o.serviceChargeAmount],
  ] as const;
  return <article className="customer-active-order">
    <div className="customer-active-order-summary">
      <div className="customer-active-order-heading"><strong>{o.orderNumber}</strong><Badge>{deliveryLabel(o)}</Badge></div>
      <p className="customer-active-order-date">{formatInSettingsTimezone(o.createdAt, undefined, DATE_FORMAT)}</p>
      <p className="customer-active-order-products">{o.items.slice(0, 2).map(item => `${item.quantity}x ${item.name}`).join(', ')}{o.items.length > 2 && ` + ${o.items.length - 2} more`}</p>
      <p className="customer-active-order-meta">{q || o.orderType.toLowerCase() === 'delivery' ? 'Delivery' : 'Pickup'}{q && ` | ${q.preferredCourier || 'Grab'}`}</p>
      <div className="customer-active-order-bottom">
        <div className="customer-active-order-amount"><span>{awaitingQuote ? 'Food subtotal - delivery fee pending' : q && o.paymentStatus !== 'Paid' ? 'Quoted total' : 'Order amount'}</span><strong>{money(awaitingQuote ? subtotal : o.total)}</strong></div>
        <button type="button" className="customer-active-order-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(value => !value)}>{expanded ? 'Hide Details' : 'See Details'}<Icon d={D.chevron} size={16} /></button>
      </div>
      {(canPay || canConfirm) && <p className="customer-active-order-action-hint">{canConfirm ? 'Confirm Received' : 'Review Total & Pay'} is available in order details.</p>}
    </div>
    <div className="customer-active-order-details" id={detailsId} hidden={!expanded}>
      <section aria-labelledby={`${detailsId}-items`}><h4 id={`${detailsId}-items`}>Order Items</h4>
        <ul>{o.items.map((item, index) => <li className="customer-active-order-item" key={index}>
          <div><strong>{item.name}</strong>{item.selectedFlavorName && <p>Chicken flavor: {item.selectedFlavorName}</p>}<IncludedChoices choices={item.includedSelections} /><p>Qty {item.quantity}{item.price != null && ` at ${money(item.price)} each`}</p></div>
          <span>{item.price == null ? 'Price not provided' : money(item.price * item.quantity)}</span>
        </li>)}</ul>
      </section>
      <section aria-labelledby={`${detailsId}-payment`}><h4 id={`${detailsId}-payment`}>Payment Summary</h4>
        <dl className="customer-active-order-values">
          {breakdown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
          {q && <div><dt>Delivery fee</dt><dd>{q.fee == null ? 'To be quoted' : money(q.fee)}</dd></div>}
          <div className="customer-active-order-total"><dt>{awaitingQuote ? 'Total after quote' : 'Grand total'}</dt><dd>{awaitingQuote ? 'Pending' : money(o.total)}</dd></div>
          <div><dt>Payment status</dt><dd>{o.paymentStatus || 'Pending'}</dd></div>
        </dl>
      </section>
      {q && <section aria-labelledby={`${detailsId}-delivery`}><h4 id={`${detailsId}-delivery`}>Delivery Information</h4>
        <dl className="customer-active-order-values customer-active-order-contact">
          <div><dt>Recipient</dt><dd>{q.recipientName}</dd></div><div><dt>Contact</dt><dd>{q.recipientPhone}</dd></div>
          <div><dt>Delivery address</dt><dd>{q.address}</dd></div>
          {q.instructions && <div><dt>Instructions</dt><dd>{q.instructions}</dd></div>}
          <div><dt>Preferred courier</dt><dd>{q.preferredCourier || 'Grab'}</dd></div>
          {q.courierService && <div><dt>Actual courier</dt><dd>{q.courierService}</dd></div>}
          {o.riderName && <div><dt>Rider name</dt><dd>{o.riderName}</dd></div>}
          {q.riderContact && <div><dt>Rider contact</dt><dd>{q.riderContact}</dd></div>}
          {q.bookingReference && <div><dt>Booking reference</dt><dd>{q.bookingReference}</dd></div>}
          <div><dt>Delivery status</dt><dd>{deliveryLabel(o)}</dd></div>
        </dl>
        {o.delivery && riderLink(o.delivery.trackingUrl, o.delivery.preferredCourier) && <a href={riderLink(o.delivery.trackingUrl, o.delivery.preferredCourier)!} target="_blank" rel="noopener noreferrer">Track Rider</a>}
      </section>}
      <section aria-labelledby={`${detailsId}-progress`}><h4 id={`${detailsId}-progress`}>Order Progress</h4>
        <p>{deliveryLabel(o)}</p>
        {o.delivery && o.paymentStatus !== 'Paid' && <DeliveryPayment order={o} onRefresh={onRefresh} />}
        <DeliveryReceiptConfirmation order={o} onRefresh={onRefresh} />
        {!q && <p>{o.paymentStatus === 'Paid' ? 'Collect your order at the store once it is ready for pickup.' : 'Complete your payment at the store to proceed with pickup.'}</p>}
      </section>
    </div>
  </article>;
}

function TrackingPanel({ orders, onRefresh }: { orders: CustomerOrder[]; onRefresh: () => Promise<void> }) {
  if (!orders.length) return null;
  return <section style={{ marginBottom: 32 }} aria-label="Active orders">
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
      <h3 style={{ fontSize: 16, fontWeight: 600, color: C.text, margin: 0 }}>Your active orders</h3>
      <span style={{ fontSize: 12.5, color: C.faint }}>{orders.length} in progress</span>
    </div>
    <div style={{ display: 'grid', gap: 10 }}>{orders.map(o => <CustomerActiveOrderCard key={o.id} o={o} onRefresh={onRefresh} />)}</div>
  </section>;
}

function HistoryDrawer({
  orders,
  menuItems,
  onClose,
}: {
  orders: CustomerOrder[];
  menuItems: Recipe[];
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState<number | null>(
    orders[0]?.id ?? null,
  );
  const findImg = (n: string) =>
    menuItems.find((r) => normalizeName(r.name) === normalizeName(n))?.image ??
    PLACEHOLDER_IMG;
  return (
    <Drawer
      title="Order history"
      subtitle={`${orders.length} saved order${orders.length !== 1 ? "s" : ""}`}
      width={460}
      onClose={onClose}
    >
      {!orders.length ? (
        <div style={{ textAlign: "center", paddingTop: 80, color: C.faint }}>
          <Icon d={D.clipboard} size={36} sw="1.3" />
          <p style={{ fontSize: 14, lineHeight: 1.7, margin: "14px 0 0" }}>
            No completed orders yet.
            <br />
            Finished orders will appear here.
          </p>
        </div>
      ) : (
        orders.map((order) => {
          const isOpen = expanded === order.id;
          const totalQty = order.items.reduce((s, i) => s + i.quantity, 0);
          const paymentLabel = String(order.paymentMethod ?? "")
            .trim()
            .replace(/_/g, " ")
            .toLowerCase()
            .replace(/\b\w/g, (c) => c.toUpperCase());
          return (
            <div
              key={order.id}
              style={{
                marginTop: 12,
                border: `1px solid ${isOpen ? C.borderStrong : C.border}`,
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : order.id)}
                aria-expanded={isOpen}
                style={{
                  width: "100%",
                  background: isOpen ? C.surfaceAlt : "transparent",
                  border: "none",
                  padding: "14px 16px",
                  cursor: "pointer",
                  fontFamily: FONT,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  textAlign: "left",
                  color: C.text,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 4,
                    }}
                  >
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {order.orderNumber}
                    </span>
                    <Badge
                      tone={
                        order.trackingStatus === "Cancelled"
                          ? "danger"
                          : "success"
                      }
                    >
                      {deliveryLabel(order)}
                    </Badge>
                  </div>
                  <div style={{ fontSize: 12, color: C.faint }}>
                    {formatInSettingsTimezone(
                      order.createdAt,
                      undefined,
                      DATE_FORMAT,
                    )}{" "}
                    · {totalQty} item{totalQty !== 1 ? "s" : ""}
                  </div>
                </div>
                <span
                  style={{ fontSize: 15, fontWeight: 600, color: C.primary }}
                >
                  {formatPHP(Number(order.total))}
                </span>
                <motion.span
                  animate={{ rotate: isOpen ? 180 : 0 }}
                  transition={SP}
                  style={{ color: C.faint, display: "flex" }}
                >
                  <Icon d={D.chevron} size={14} />
                </motion.span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    key="lines"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.25, ease: EASE }}
                    style={{ overflow: "hidden" }}
                  >
                    {order.items.map((item, i) => (
                      <div
                        key={`${order.id}-${i}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          padding: "10px 16px",
                          borderTop: `1px solid ${C.border}`,
                        }}
                      >
                        <Img src={findImg(item.name)} size={38} />
                        <span
                          style={{
                            flex: 1,
                            fontSize: 13,
                            color: C.text,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.name}
                          <IncludedChoices choices={item.includedSelections} />
                        </span>
                        <span style={{ fontSize: 12.5, color: C.muted }}>
                          x{item.quantity}
                        </span>
                      </div>
                    ))}
                    <div
                      style={{
                        padding: "10px 16px",
                        borderTop: `1px solid ${C.border}`,
                        fontSize: 12,
                        color: C.faint,
                      }}
                    >
                      {paymentLabel} ·{" "}
                      {order.paymentStatus ?? order.trackingStatus}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })
      )}
    </Drawer>
  );
}

// ── Cart drawer ────────────────────────────────────────────────────────────
function CartDrawer({
  cart,
  billing,
  storeOpen,
  stockWarningId,
  onClose,
  onRemove,
  onChangeQty,
  sauces,
  onSelectSauce,
  onEditIncluded,
  onClear,
  onSendPayment,
  onVerifyPayment,
  onPlaceOrder,
  paymentSession,
  paymentMessage,
  paymentTestingNotice,
  isSubmitting,
  selectedPaymentMethod,
  onPaymentMethodChange,
  onRequestCashTerms,
  onRequestDelivery,
}: {
  cart: CartItem[];
  billing: Billing;
  storeOpen: boolean;
  stockWarningId: number | null;
  onClose: () => void;
  sauces: { id: number; name: string }[];
  onSelectSauce: (id: number, sauceId: number) => void;
  onEditIncluded: (id: number) => void;
  onRemove: (id: number) => void;
  onChangeQty: (id: number, delta: number) => void;
  onClear: () => void;
  onSendPayment: () => void;
  onVerifyPayment: () => void;
  onPlaceOrder: () => void;
  paymentSession: PaymentSessionState | null;
  paymentMessage: string | null;
  paymentTestingNotice: ReactNode;
  isSubmitting: boolean;
  selectedPaymentMethod: PaymentMethodType;
  onPaymentMethodChange: (m: PaymentMethodType) => void;
  onRequestCashTerms: () => void;
  onRequestDelivery: () => void;
}) {
  const totalQty = cart.reduce((s, i) => s + i.quantity, 0);
  const isCash = selectedPaymentMethod === "cash";
  // The main button changes with the payment step.
  const [primaryLabel, primaryAction] = isCash
    ? ["Place order", onRequestCashTerms]
    : paymentSession?.paid
      ? ["Place order", onPlaceOrder]
      : paymentSession
        ? ["Check Payment", paymentSession.checkoutSessionId ? onVerifyPayment : onSendPayment]
        : ["Pay Online", onRequestDelivery];
  const note = (color: string, text: string) => (
    <p style={{ fontSize: 12.5, color, lineHeight: 1.6, margin: "0 0 12px" }}>
      {text}
    </p>
  );

  const footer =
    cart.length > 0 ? (
      <>
        <div style={{ display: "grid", gap: 8, marginBottom: 16 }}>
          {(
            [
              ["Subtotal", billing.subtotal],
              ...(billing.taxAmount > 0 ? [["Included tax", billing.taxAmount] as [string, number]] : []),
            ] as [string, number][]
          ).map(([label, value]) => (
            <div
              key={label}
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: 13,
                color: C.muted,
              }}
            >
              <span>{label}</span>
              <span>{formatPHP(value)}</span>
            </div>
          ))}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
              paddingTop: 10,
              borderTop: `1px solid ${C.border}`,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 600, color: C.text }}>
              Total
            </span>
            <span
              style={{
                fontSize: 24,
                fontWeight: 700,
                color: C.primary,
                letterSpacing: "-0.02em",
              }}
            >
              {formatPHP(billing.grandTotal)}
            </span>
          </div>
        </div>
        <PaymentMethodSelector
          selected={selectedPaymentMethod}
          onChange={onPaymentMethodChange}
          disabled={!isCash && !!paymentSession}
        />
        {paymentMessage?.includes("My Profile") && <Button href="/my-account">Open My Profile</Button>}
        {paymentMessage &&
          note(
            isCash ? C.danger : paymentSession?.paid ? C.success : C.muted,
            paymentMessage,
          )}
        {!isCash && paymentTestingNotice}
        {!storeOpen && note(C.danger, STORE_CLOSED_MESSAGE)}
        {!isCash && paymentSession?.checkoutUrl && !paymentSession.paid && (
          <div style={{ marginBottom: 10 }}>
            <Button full href={paymentSession.checkoutUrl}>
              Open PayMongo checkout
            </Button>
          </div>
        )}
        <Button
          full
          variant="primary"
          disabled={isSubmitting || !storeOpen}
          onClick={primaryAction}
        >
          {isSubmitting ? "Please wait..." : primaryLabel}
        </Button>
        <p
          style={{
            textAlign: "center",
            fontSize: 11.5,
            color: C.faint,
            margin: "12px 0 0",
          }}
        >
          {isCash
            ? "Pickup only. Pay at the store."
            : "Delivery. Submit your details first; review the cashier quotation before paying online."}
        </p>
      </>
    ) : undefined;

  return (
    <Drawer
      title="Your order"
      subtitle={`${totalQty} item${totalQty !== 1 ? "s" : ""}`}
      width={440}
      onClose={onClose}
      actions={
        cart.length > 0 ? (
          <Button variant="danger" small onClick={onClear}>
            Clear
          </Button>
        ) : undefined
      }
      footer={footer}
    >
      {!cart.length ? (
        <p
          style={{
            textAlign: "center",
            paddingTop: 80,
            color: C.faint,
            fontSize: 14,
            lineHeight: 1.7,
          }}
        >
          Your order is empty.
          <br />
          Add items from the menu to get started.
        </p>
      ) : (
        cart.map(({ recipe, quantity, selectedFlavorProductId, includedSelections, lineId }) => (
          <div
            key={lineId ?? recipe.id}
            style={{
              display: "flex",
              gap: 14,
              padding: "16px 0",
              borderBottom: `1px solid ${C.border}`,
            }}
          >
            <Img src={recipe.image} size={56} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <p
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: C.text,
                    margin: 0,
                  }}
                >
                  {recipe.name}
                </p>
                <span
                  style={{ fontSize: 14, fontWeight: 600, color: C.primary }}
                >
                  {formatPHP(recipe.price * quantity)}
                </span>
              </div>
              <IncludedChoices choices={includedSelections} flavorId={selectedFlavorProductId} />
              {hasIncludedChoices(recipe.customizations) && <button type="button" className="mt-2 text-xs underline" onClick={() => onEditIncluded(lineId ?? recipe.id)}>Change included selections</button>}
              {recipe.requiresSauce && (
                <label className="text-orange-700 dark:text-orange-300" style={{ display: "block", marginTop: 8, fontSize: 12 }}>
                  Chicken Flavor (required)
                  <select aria-label={`Included sauce for ${recipe.name}`} value={selectedFlavorProductId ?? ""}
                    onChange={(event) => onSelectSauce(lineId ?? recipe.id, Number(event.target.value))}
                    className="text-orange-700 dark:text-orange-300" style={{ display: "block", width: "100%", background: C.surfaceAlt, padding: 8 }}>
                    <option value="">Choose one sauce</option>
                    {sauces.map((sauce) => <option key={sauce.id} value={sauce.id}>{sauce.name}</option>)}
                  </select>
                </label>
              )}
              {stockWarningId === recipe.id && (
                <p style={{ fontSize: 12, color: C.danger, margin: "4px 0 0" }}>
                  Only {recipe.stock} in stock. You can't add more.
                </p>
              )}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 10,
                }}
              >
                <Stepper
                  qty={quantity}
                  max={getEffectiveMaxQuantity(recipe.stock)}
                  name={recipe.name}
                  onChange={(d) => onChangeQty(lineId ?? recipe.id, d)}
                />
                <Button
                  variant="ghost"
                  small
                  onClick={() => onRemove(lineId ?? recipe.id)}
                >
                  Remove
                </Button>
              </div>
            </div>
          </div>
        ))
      )}
    </Drawer>
  );
}

// ── Email verification ─────────────────────────────────────────────────────
function EmailVerificationPanel({
  email,
  code,
  error,
  success,
  isVerifying,
  isResending,
  onCodeChange,
  onVerify,
  onResend,
}: {
  email: string;
  code: string;
  error: string;
  success: string;
  isVerifying: boolean;
  isResending: boolean;
  onCodeChange: (v: string) => void;
  onVerify: () => void;
  onResend: () => void;
}) {
  return (
    <section
      style={{
        marginBottom: 28,
        padding: 20,
        borderRadius: 12,
        background: C.surface,
        border: `1px solid ${C.borderStrong}`,
      }}
    >
      <h3
        style={{
          margin: "0 0 6px",
          fontSize: 16,
          fontWeight: 600,
          color: C.text,
        }}
      >
        Verify your email to place orders
      </h3>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: C.muted }}>
        We sent a 6-digit code to{" "}
        <strong style={{ color: C.text }}>{email}</strong>. Enter it below to
        unlock online ordering.
      </p>
      {error && (
        <p style={{ margin: "12px 0 0", color: C.danger, fontSize: 12.5 }}>
          {error}
        </p>
      )}
      {success && (
        <p style={{ margin: "12px 0 0", color: C.success, fontSize: 12.5 }}>
          {success}
        </p>
      )}
      <div
        style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}
      >
        <input
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          inputMode="numeric"
          maxLength={6}
          placeholder="6-digit code"
          aria-label="Verification code"
          style={{
            flex: "1 1 180px",
            minWidth: 0,
            borderRadius: 8,
            border: `1px solid ${C.borderStrong}`,
            background: C.bg,
            color: C.text,
            padding: "12px 14px",
            textAlign: "center",
            letterSpacing: "0.3em",
            fontSize: 16,
            fontWeight: 600,
            outline: "none",
            fontFamily: FONT,
          }}
        />
        <Button
          variant="primary"
          disabled={isVerifying || code.trim().length !== 6}
          onClick={onVerify}
        >
          {isVerifying ? "Verifying..." : "Verify"}
        </Button>
        <Button disabled={isResending} onClick={onResend}>
          {isResending ? "Sending..." : "Resend code"}
        </Button>
      </div>
    </section>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────
export default function Delicacy() {
  const navigate = useNavigate();
  const { width, isNarrowPhone } = useViewport();
  const isNarrow = width < 900;
  const { user, updateUser } = useAuth();
  const confirmLogout = useConfirmLogout();
  const customerUserId = user ? Number(user.userId) : 0;
  const customerName = user?.username ?? "The Crunch Customer";
  const customerEmail = user?.email ?? "";
  const customerNeedsVerification =
    String(user?.role || "")
      .trim()
      .toLowerCase() === "customer" && user?.email_verified !== true;

  // Menu data
  const [menuItems, setMenuItems] = useState<Recipe[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [activeCategory, setActiveCategory] = useState("All");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const savedCart = useRef<{ productId: number; quantity: number; selectedFlavorProductId?: number; lineId?: number; includedSelections?: IncludedChoice[] }[] | null>(null);
  const [sauces, setSauces] = useState<{ id: number; name: string; kind?: 'sauces' | null; categoryKey?: string | null }[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("the-crunch:customer-cart") || "[]");
      savedCart.current = Array.isArray(saved) ? saved.filter((item) =>
        Number.isSafeInteger(item?.productId) && item.productId > 0 &&
        Number.isSafeInteger(item?.quantity) && item.quantity > 0) : [];
    } catch { savedCart.current = []; }
  }, []);

  // Hosted checkout retains precedence over the ordinary browser cart.
  const [cart, setCart] = useState<CartItem[]>(
    () => readPendingPayMongoCheckout(customerUserId)?.cart ?? [],
  );
  useEffect(() => {
    if (loading || loadError || savedCart.current !== null) return;
    try {
      sessionStorage.setItem("the-crunch:customer-cart", JSON.stringify(cart.map((item) => ({
        productId: item.recipe.id, quantity: item.quantity,
        selectedFlavorProductId: item.selectedFlavorProductId,
        lineId: item.lineId, includedSelections: item.includedSelections,
      }))));
    } catch { /* Cart remains usable when browser storage is unavailable. */ }
  }, [cart, loading, loadError]);
  const [includedTarget, setIncludedTarget] = useState<Recipe | null>(null);
  const [includedEditingId, setIncludedEditingId] = useState<number | null>(null);
  const nextLineId = useRef(Date.now());
  const [paymentSession, setPaymentSession] =
    useState<PaymentSessionState | null>(null);
  const [deliveryProfile, setDeliveryProfile] = useState<{username: string; phoneNumber: string; deliveryAddress: string} | null>(null);
  const [deliveryFormOpen, setDeliveryFormOpen] = useState(false);
  const deliveryRequestKey = useRef<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethodType>("gcash");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [stockWarningId, setStockWarningId] = useState<number | null>(null);

  // Orders
  const [orderHistory, setOrderHistory] = useState<CustomerOrder[]>([]);
  const [activeOrders, setActiveOrders] = useState<CustomerOrder[]>([]);
  const [placed, setPlaced] = useState<{ num: string; cash: boolean } | null>(
    null,
  );

  // Overlays
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const getLoginReturnTo = () => {
    const url = new URL(window.location.href);
    if (drawerOpen) url.searchParams.set("resume", "cart");
    else if (historyOpen) url.searchParams.set("resume", "orders");
    return url.pathname + url.search + url.hash;
  };
  useEffect(() => {
    if (!user) return;
    const url = new URL(window.location.href);
    const resume = url.searchParams.get("resume");
    if (resume !== "cart" && resume !== "orders") return;
    if (resume === "cart") setDrawerOpen(true);
    else setHistoryOpen(true);
    url.searchParams.delete("resume");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [user]);

  const [showCashTerms, setShowCashTerms] = useState(false);
  const [showLoginRequired, setShowLoginRequired] = useState(false);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [scrolled, setScrolled] = useState(false);

  // Settings
  const [billingSettings, setBillingSettings] =
    useState<BillingSettings>(DEFAULT_BILLING);
  const [storeSettings, setStoreSettings] =
    useState<StoreStatusSettings>(DEFAULT_STORE);
  const [storeSettingsLoaded, setStoreSettingsLoaded] = useState(false);
  const [storeNow, setStoreNow] = useState(() => new Date());
  const [restaurantSettings, setRestaurantSettings] = useState(
    GENERAL_SETTINGS_DEFAULTS,
  );

  // Email verification
  const [verificationCode, setVerificationCode] = useState("");
  const [verificationError, setVerificationError] = useState<string | null>(
    null,
  );
  const [verificationSuccess, setVerificationSuccess] = useState<string | null>(
    null,
  );
  const [isVerifyingEmail, setIsVerifyingEmail] = useState(false);
  const [isResending, setIsResending] = useState(false);

  const cardRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const submittingRef = useRef(false); // blocks double submits
  const deepLinkHandled = useRef(false); // makes the ?item= deep link run once

  // The header is fixed; a spacer of the same (measured) height keeps content below it.
  const navRef = useRef<HTMLElement | null>(null);
  const [navHeight, setNavHeight] = useState(68);
  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const update = () => setNavHeight(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Lock page scrolling while any overlay is open.
  const overlayOpen =
    showCashTerms || !!placed || drawerOpen || historyOpen;
  useEffect(() => {
    if (!overlayOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [overlayOpen]);

  // Header gets a more solid background after scrolling.
  useEffect(() => {
    const fn = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", fn, { passive: true });
    return () => window.removeEventListener("scroll", fn);
  }, []);

  // Billing and store-hours settings, then restaurant name/tagline/contact.
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const refresh = () => {
      if (inFlight) return;
      inFlight = true;
      void api
        .get<Record<string, unknown>>("/settings")
        .then((data) => {
          if (cancelled) return;
          setBillingSettings({
            taxRate: data?.taxBreakdownEnabled === true && Number.isFinite(Number(data.taxRate)) && Number(data.taxRate) >= 0 && Number(data.taxRate) <= 100 ? Number(data.taxRate) : 0,
            serviceCharge: 0,
          });
          const mode = data?.storeStatusMode;
          const pick = (k: keyof StoreStatusSettings) =>
            String(data?.[k] || DEFAULT_STORE[k]);
          setStoreSettingsLoaded(true);
          setStoreSettings({
            weekdayOpenTime: pick("weekdayOpenTime"),
            weekdayCloseTime: pick("weekdayCloseTime"),
            weekendOpenTime: pick("weekendOpenTime"),
            weekendCloseTime: pick("weekendCloseTime"),
            storeStatusMode:
              mode === "manual_open" || mode === "manual_closed" ? mode : "auto",
            timezone: pick("timezone"),
          });
        })
        .catch(() => {
          if (!cancelled) {
            setBillingSettings(DEFAULT_BILLING);
            setStoreSettingsLoaded(false);
          }
        }).finally(() => { inFlight = false; });
    };
    refresh();
    const refreshTimer = window.setInterval(refresh, 30_000);
    const clock = window.setInterval(() => {
      const now = new Date();
      setStoreNow(previous => Math.floor(previous.getTime() / 60_000) === Math.floor(now.getTime() / 60_000) ? previous : now);
    }, 1000);
    const onVisibility = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    fetchGeneralSettings().then((d) => {
      if (!cancelled) setRestaurantSettings(d);
    });
    return () => {
      cancelled = true;
      window.clearInterval(refreshTimer);
      window.clearInterval(clock);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Load the menu. A failed request shows an error, an empty menu shows an empty state.
  const loadMenuItems = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    setLoadError(false);
    try {
      const [productRows, configuredCategories] = await Promise.all([
        api.get<InventoryMenuRow[]>("/products?item_type=menu_item"),
        api
          .get<MenuCategoryRecord[]>("/settings/menu-categories?activeOnly=1")
          .catch(() => []),
      ]);
      setSauces(productRows.filter((row) =>
        isSelectionOnlySauceCategory(row.category, configuredCategories) &&
        normalizeName(row.availability_status) !== "hidden" &&
        !isUnavailable(row.availability_status))
        .map((row) => ({ id: Number(row.product_id ?? row.id), name: String(row.product_name ?? row.name), categoryKey: row.included_category_key, kind: row.included_selection_kind === 'sauces' ? 'sauces' as const : null })));
      // Exclude selection-only sauce labels from the purchasable catalog,
      // category tabs and cart refresh; keep normal sellable sauces visible.
      const recipes = mapMenuRows(
        productRows.filter(
          (row) =>
            !isSelectionOnlySauceCategory(row.category, configuredCategories),
        ),
      );
      const visibleCategories = getVisibleCategories(
        recipes,
        configuredCategories,
      );
      setMenuItems(recipes);
      setCategories(visibleCategories);
      setActiveCategory((current) =>
        visibleCategories.includes(current) ? current : "All",
      );
      // Refresh availability without removing entries or changing user-entered quantities.
      const restored = savedCart.current;
      savedCart.current = null;
      setCart((prev) =>
        (prev.length ? prev : (restored ?? []).flatMap((item) => {
          const recipe = recipes.find((entry) => entry.id === item.productId);
          return recipe ? [{ recipe, quantity: item.quantity, selectedFlavorProductId: item.selectedFlavorProductId, lineId: item.lineId, includedSelections: item.includedSelections }] : [];
        })).flatMap((item) => {
          const current = recipes.find((r) => r.id === item.recipe.id);
          return [{ ...item, recipe: current
            ? { ...item.recipe, stock: current.stock, available: current.available, requiresSauce: current.requiresSauce, customizations: current.customizations, ingredients: current.ingredients }
            : { ...item.recipe, stock: 0, available: false } }];
        }),
      );
    } catch (error) {
      console.error("Failed to load menu:", error);
      setLoadError(true);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void loadMenuItems(true);
  }, [loadMenuItems]);

  // Refresh stock when the customer returns to the tab.
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void loadMenuItems(false);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadMenuItems]);

  // Payment return: restore the trusted session/cart handoff created before redirect.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get("payment"),
      returnedSessionId = params.get("session_id");
    const pending = readPendingPayMongoCheckout(customerUserId);
    const sessionId = returnedSessionId || pending?.checkoutSessionId || null;
    if (!state) {
      if (pending?.checkoutSessionId) {
        setPaymentSession({
          checkoutSessionId: pending.checkoutSessionId,
          checkoutUrl: pending.checkoutUrl,
          status: "active",
          paid: false,
          paymentReference: null,
        });
        setPaymentMessage(
          "You have an unfinished PayMongo checkout. Continue it or check its status.",
        );
      }
      return;
    }
    const clearUrl = () => {
      const u = new URL(window.location.href);
      u.searchParams.delete("payment");
      u.searchParams.delete("session_id");
      window.history.replaceState({}, "", `${u.pathname}${u.search}${u.hash}`);
    };
    if (state === "cancelled") {
      setDrawerOpen(true);
      if (pending?.checkoutSessionId) {
        setPaymentSession({
          checkoutSessionId: pending.checkoutSessionId,
          checkoutUrl: pending.checkoutUrl,
          status: "active",
          paid: false,
          paymentReference: null,
        });
      }
      setPaymentMessage(
        "PayMongo checkout was closed. You can reopen the same secure checkout when you're ready.",
      );
      clearUrl();
      return;
    }
    if (state !== "success" || !sessionId) {
      clearUrl();
      return;
    }
    setDrawerOpen(true);
    setPaymentMessage("Verifying your PayMongo payment...");
    let cancelled = false;
    (async () => {
      try {
        const d = await api.get<VerifyResult>(`/paymongo/verify/${sessionId}`);
        if (cancelled) return;
        setPaymentSession({
          checkoutSessionId: sessionId,
          checkoutUrl: pending?.checkoutUrl || "",
          ...d,
        });
        setPaymentMessage(
          d.paid
            ? "Payment confirmed. Finalizing your order securely..."
            : "Payment is still pending. Please check again.",
        );
      } catch (error) {
        if (!cancelled)
          setPaymentMessage(
            error instanceof Error
              ? error.message
              : "Could not verify payment automatically. Select Check payment status.",
          );
      } finally {
        clearUrl();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerUserId]);

  // Deep link: ?showOrderModal=true opens the order type dialog.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("showOrderModal") !== "true") return;

    url.searchParams.delete("showOrderModal");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, []);

  // Deep link: ?item=name scrolls to that product once the menu has loaded.
  useEffect(() => {
    if (deepLinkHandled.current || !menuItems.length) return;
    const slug = new URL(window.location.href).searchParams.get("item");
    if (!slug) return;
    deepLinkHandled.current = true;
    const needle = decodeURIComponent(slug).trim().toLowerCase();
    const match =
      menuItems.find((r) => normalizeName(r.name) === needle) ??
      menuItems.find(
        (r) =>
          normalizeName(r.name).includes(needle) ||
          needle.includes(normalizeName(r.name)),
      );
    if (!match) return;
    setActiveCategory("All");
    setTimeout(() => {
      const el = cardRefs.current[match.id];
      if (el) {
        const r = el.getBoundingClientRect();
        window.scrollTo({
          top: r.top + window.scrollY - window.innerHeight / 2 + r.height / 2,
          behavior: "smooth",
        });
      }
      setHighlightedId(match.id);
      setTimeout(() => setHighlightedId(null), 3200);
    }, 480);
  }, [menuItems]);

  // Customer's active orders and history.
  const fetchOrders = useCallback(async () => {
    if (!customerUserId) return;
    try {
      const d = await api.get<{
        activeOrders: CustomerOrder[];
        historyOrders: CustomerOrder[];
      }>(`/orders/customer/${customerUserId}`);
      setActiveOrders(d.activeOrders ?? []);
      setOrderHistory(d.historyOrders ?? []);
    } catch (e) {
      console.error("Failed to load orders:", e);
    }
  }, [customerUserId]);
  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);
  useEventInvalidation({
    topics: ["orders.changed"],
    onInvalidate: fetchOrders,
    enabled: customerUserId > 0,
  });

  // ── Derived values ───────────────────────────────────────────────────────
  const displayed = menuItems.filter(
    (r) => activeCategory === "All" || r.category === activeCategory,
  );
  const totalItems = cart.reduce((s, i) => s + i.quantity, 0);
  const billing = calcBilling(
    cart.reduce((s, i) => s + i.recipe.price * i.quantity, 0),
    billingSettings,
  );
  const storeOpen = storeSettingsLoaded && getStoreOpen(storeSettings, storeNow);
  const initials = customerName
    .split(" ")
    .map((w: string) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  // ── Cart actions ─────────────────────────────────────────────────────────
  const flashStockWarning = (id: number) => {
    setStockWarningId(id);
    setTimeout(() => setStockWarningId((p) => (p === id ? null : p)), 2400);
  };
  const clearPayment = () => {
    setPaymentSession(null);
    setPaymentMessage(null);
    removePendingPayMongoCheckout(customerUserId);
  };

  const fitsCart = (lines: CartItem[]) => cartFitsInventory(
    lines.map((entry) => ({ id: entry.recipe.id, quantity: entry.quantity, includedSelections: entry.includedSelections })),
    [...menuItems, ...sauces.map((sauce) => ({ id: sauce.id, ingredients: [] }))],
  );

  const addToCart = (recipe: Recipe) => {
    if (!recipe.available) return;
    if (recipe.requiresSauce || hasIncludedChoices(recipe.customizations)) { setIncludedEditingId(null); setIncludedTarget(recipe); return; }
    const existing = cart.find((c) => c.recipe.id === recipe.id && !c.lineId);
    const nextQty = (existing?.quantity ?? 0) + 1;
    if (nextQty > getEffectiveMaxQuantity(recipe.stock) || !fitsCart([...cart.filter((entry) => entry !== existing), { recipe, quantity: nextQty }])) {
      flashStockWarning(recipe.id);
      return;
    }
    clearPayment();
    setCart((p) =>
      existing
        ? p.map((c) =>
            c.recipe.id === recipe.id ? { ...c, quantity: nextQty } : c,
          )
        : [...p, { recipe, quantity: 1 }],
    );
  };
  const removeFromCart = (id: number) => {
    clearPayment();
    setCart((p) => p.filter((c) => (c.lineId ?? c.recipe.id) !== id));
  };
  // Quantity can never go above the real stock.
  const changeQty = (id: number, delta: number) => {
    const item = cart.find((c) => (c.lineId ?? c.recipe.id) === id) ?? cart.find((c) => c.recipe.id === id);
    if (!item) return;
    const max = getEffectiveMaxQuantity(item.recipe.stock),
      next = item.quantity + delta;
    if (delta > 0 && next > max) {
      flashStockWarning(id);
      return;
    }
    if (delta > 0 && !fitsCart(cart.map((entry) => entry === item ? { ...entry, quantity: next } : entry))) { flashStockWarning(item.recipe.id); return; }
    clearPayment();
    setCart((p) =>
      p
        .map((c) =>
          c === item ? { ...c, quantity: Math.min(next, max) } : c,
        )
        .filter((c) => c.quantity > 0),
    );
  };
  const clearCart = () => {
    setCart([]);
    clearPayment();
  };

  // ── Ordering and payment ─────────────────────────────────────────────────
  const buildItems = () =>
    cart.map((i) => ({
      product_id: i.recipe.id,
      selected_flavor_product_id: i.selectedFlavorProductId,
      included_selections: i.includedSelections,
      qty: i.quantity,
      subtotal: i.recipe.price * i.quantity,
      name: i.recipe.name,
      price: i.recipe.price,
    }));

  // Everything that must be true before an order or payment can start.
  const canOrder = () => {
    const fail = (msg: string) => {
      setPaymentMessage(msg);
      return false;
    };
    if (!user) return fail("Please log in first before placing an order.");
    if (user.role && !isCustomerUser(user.role))
      return fail("Please log in using a customer account to place an order.");
    if (customerNeedsVerification) {
      setVerificationError("Please verify your email before placing an order.");
      setVerificationSuccess(null);
      return fail("Please verify your email before placing an order.");
    }
    if (!storeSettingsLoaded || !getStoreOpen(storeSettings)) return fail(STORE_CLOSED_MESSAGE);
    if (cart.some((item) => item.recipe.requiresSauce && !sauces.some((sauce) => sauce.id === item.selectedFlavorProductId)))
      return fail("Choose one included sauce for each meal that requires it.");
    if (
      cart.some(
        (i) =>
          !Number.isInteger(i.quantity) ||
          i.quantity < 1 ||
          i.quantity > getEffectiveMaxQuantity(i.recipe.stock),
      )
    )
      return fail(
        "One or more items exceed the available stock or the 999-unit limit. Please adjust quantities.",
      );
    return true;
  };

  // Saves the order once, guarded against double submits. Then refreshes data and shows the confirmation.
  const submitOrder = async (
    extra: Record<string, unknown>,
    cash: boolean,
    fallbackMsg: string,
  ) => {
    if (submittingRef.current || !canOrder()) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const r = await api.post<{ orderId: number; orderNumber: string }>(
        "/orders",
        {
          items: buildItems(),
          total: billing.grandTotal,
          customerUserId,
          customer_email: customerEmail,
          order_type: "take-out",
          ...extra,
        },
      );
      await Promise.all([fetchOrders(), loadMenuItems(false)]);
      setPlaced({ num: r.orderNumber || `#${r.orderId}`, cash });
      clearPayment();
      setDrawerOpen(false);
      setTimeout(() => setCart([]), 320);
    } catch (e) {
      console.error(e);
      setPaymentMessage(e instanceof Error ? e.message : fallbackMsg);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const openDelivery = async () => {
    if (!canOrder()) { if (!user) setShowLoginRequired(true); return; }
    try {
      const profile = await api.get<{username:string;phoneNumber:string;deliveryAddress:string}>('/users/me');
      if (!profile.phoneNumber || !profile.deliveryAddress) {setPaymentMessage('Pay Online is Delivery. Save your phone number and complete delivery address in My Profile first.'); return;}
      setDeliveryProfile(profile); setPaymentMessage(null); setDeliveryFormOpen(true);
    } catch (e) {setPaymentMessage(e instanceof Error ? e.message : 'Unable to load My Profile');}
  };
  const requestDelivery = async (details: Record<string, string>) => {
    if (submittingRef.current || !canOrder()) return;
    submittingRef.current = true; setIsSubmitting(true); setPaymentMessage(null);
    try {
      deliveryRequestKey.current ||= newCheckoutRequestId();
      await api.post('/orders/delivery-request', { ...details, items: buildItems(), deliveryRequestKey: deliveryRequestKey.current });
      deliveryRequestKey.current = null;
      await fetchOrders(); setDeliveryFormOpen(false); setDrawerOpen(false); setCart([]);
    } catch (e) { setPaymentMessage(e instanceof Error ? e.message : 'Delivery request failed'); }
    finally { submittingRef.current = false; setIsSubmitting(false); }
  };

  const handleRequestCashTerms = () => {
    if (!isSubmitting && cart.length) {
      if (canOrder()) {
        setShowCashTerms(true);
      } else if (!user) {
        setShowLoginRequired(true);
      }
    }
  };
  const handlePlaceCashOrder = () =>
    submitOrder(
      { payment_method: "cash_on_pickup", payment_status: "Pending Payment" },
      true,
      "Could not place your order. Please try again.",
    );

  const handlePlaceOrder = () => {
    if (isSubmitting || !paymentSession?.paid) {
      setPaymentMessage(
        "Please complete and verify your PayMongo payment first.",
      );
      return;
    }
    return submitOrder(
      {
        payment_method: "gcash",
        checkout_session_id: paymentSession.checkoutSessionId,
        payment_reference:
          paymentSession.paymentReference || paymentSession.checkoutSessionId,
        payment_status: "Paid",
      },
      false,
      "Payment received, but the order could not be placed. Please try again.",
    );
  };

  const testingPayment = useTestingPaymentConfirmation();
  const handleSendPayment = async () => {
    if (isSubmitting || !cart.length) return;
    if (!canOrder()) {
      if (!user) setShowLoginRequired(true);
      return;
    }
    setIsSubmitting(true);
    setPaymentMessage(null);
    try {
      if (!await testingPayment.confirm()) return;
      const existingPending = readPendingPayMongoCheckout(customerUserId);
      const currentFingerprint = cartPaymentFingerprint(cart);
      if (
        existingPending?.checkoutSessionId &&
        existingPending.checkoutUrl &&
        cartPaymentFingerprint(existingPending.cart) === currentFingerprint &&
        !(await api.get<{ simulated: boolean }>("/paymongo/mode")).simulated
      ) {
        window.location.href = existingPending.checkoutUrl;
        return;
      }
      const checkoutRequestId =
        existingPending &&
        cartPaymentFingerprint(existingPending.cart) === currentFingerprint
          ? existingPending.checkoutRequestId
          : newCheckoutRequestId();
      const pendingCheckout: PendingPayMongoCheckout = {
        customerUserId,
        checkoutRequestId,
        checkoutSessionId: null,
        checkoutUrl: null,
        cart,
        createdAt:
          existingPending?.checkoutRequestId === checkoutRequestId
            ? existingPending.createdAt
            : Date.now(),
      };
      if (!writePendingPayMongoCheckout(pendingCheckout)) {
        throw new Error(
          "Secure payment recovery is unavailable in this browser. Enable site storage or use Cash on Pickup.",
        );
      }
      const d = await api.post<{
        checkoutSessionId: string;
        checkoutUrl: string | null;
        status: string;
        simulated?: boolean;
        paid?: boolean;
        paymentReference?: string | null;
      }>("/paymongo/create-checkout", {
        items: buildItems(),
        checkoutRequestId,
      });
      if (
        !writePendingPayMongoCheckout({
          ...pendingCheckout,
          checkoutSessionId: d.checkoutSessionId,
          checkoutUrl: d.checkoutUrl,
        })
      ) {
        throw new Error(
          "Could not preserve the PayMongo checkout for the return redirect.",
        );
      }
      setPaymentSession({
        checkoutSessionId: d.checkoutSessionId,
        checkoutUrl: d.checkoutUrl,
        status: d.status,
        paid: false,
        paymentReference: d.paymentReference ?? null,
      });
      if (d.simulated) {
        setPaymentMessage("Simulated payment ready. Click Check Payment to continue. No actual payment will be charged.");
        return;
      }
      if (!d.checkoutUrl)
        throw new Error(
          "The payment checkout link was not returned. Please try again.",
        );
      setPaymentMessage("Redirecting to PayMongo checkout...");
      window.location.href = d.checkoutUrl;
    } catch (error) {
      setPaymentMessage(
        error instanceof Error
          ? error.message
          : "Could not start PayMongo payment. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyPayment = async () => {
    if (isSubmitting || !paymentSession) return;
    setIsSubmitting(true);
    try {
      const d = await api.get<VerifyResult>(
        `/paymongo/verify/${paymentSession.checkoutSessionId}`,
      );
      setPaymentSession({ ...paymentSession, ...d });
      setPaymentMessage(
        d.paid
          ? "Payment confirmed. Finalizing your order securely..."
          : "Payment is still pending. Finish PayMongo checkout, then check again.",
      );
    } catch (error) {
      setPaymentMessage(
        error instanceof Error
          ? error.message
          : "Could not verify payment. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const autoFinalizedSessionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!paymentSession?.paid || isSubmitting) return;
    if (autoFinalizedSessionRef.current === paymentSession.checkoutSessionId)
      return;
    autoFinalizedSessionRef.current = paymentSession.checkoutSessionId;
    void handlePlaceOrder();
  }, [paymentSession?.paid, paymentSession?.checkoutSessionId, isSubmitting]);

  // ── Email verification ───────────────────────────────────────────────────
  const handleVerifyEmail = async () => {
    const code = verificationCode.replace(/\D/g, "").slice(0, 6);
    if (!customerEmail || code.length !== 6) {
      setVerificationError("Enter the 6-digit verification code.");
      return;
    }
    setIsVerifyingEmail(true);
    setVerificationError(null);
    setVerificationSuccess(null);
    try {
      await authApi.verifyEmail(customerEmail, code);
      updateUser({ email_verified: true });
      setVerificationSuccess(
        "Email verified. You can now place online orders.",
      );
      setVerificationCode("");
      setPaymentMessage(null);
    } catch (err: any) {
      setVerificationError(err.message || "Could not verify email.");
    } finally {
      setIsVerifyingEmail(false);
    }
  };
  const handleResendVerification = async () => {
    if (!customerEmail) {
      setVerificationError("No customer email found for this account.");
      return;
    }
    setIsResending(true);
    setVerificationError(null);
    setVerificationSuccess(null);
    try {
      await authApi.resendVerification(customerEmail);
      setVerificationSuccess(
        "A new verification code has been sent to your email.",
      );
    } catch (err: any) {
      setVerificationError(
        err.message || "Could not resend the verification code.",
      );
    } finally {
      setIsResending(false);
    }
  };

  // ── Header pieces ────────────────────────────────────────────────────────
  // "Menu" opens the order type dialog, the other links navigate.
  const navLinks = (
    <nav
      aria-label="Main"
      style={{ display: "flex", alignItems: "center", gap: 8 }}
    >
      {NAV_LINKS.map((item) => {
        const current = item.label === "Menu";
        return (
          <button
            key={item.label}
            type="button"
            onClick={() =>
              navigate(item.path)
            }
            className="customer-nav-link"
            aria-current={current ? "page" : undefined}
          >
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );

  const badge: CSSProperties = {
    borderRadius: 4,
    minWidth: 18,
    height: 18,
    fontSize: 10.5,
    fontWeight: 700,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0 5px",
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="customer-menu"
        style={{
          fontFamily: FONT,
          background: C.bg,
          minHeight: "100vh",
          paddingBottom: 96,
          color: C.text,
        }}
      >
        {/* ── Header ── */}
        <motion.header
          ref={navRef}
          initial={false}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.5, ease: EASE }}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 100,
            boxSizing: "border-box",
            background: scrolled ? "var(--customer-panel, rgba(20,15,12,0.97))" : "var(--customer-panel, rgba(20,15,12,0.85))",
            backdropFilter: "blur(16px)",
            borderBottom: `1px solid ${C.border}`,
            transition: "background .3s",
          }}
        >
          <div
            style={{
              maxWidth: 1440,
              margin: "0 auto",
              padding: isNarrowPhone ? "10px 14px" : "0 clamp(16px,4vw,40px)",
              minHeight: 64,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <button
              type="button"
              onClick={() => navigate(HOME_PATH)}
              aria-label={`${restaurantSettings.restaurantName} home`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
                fontFamily: FONT,
                color: C.text,
                minWidth: 0,
              }}
            >
              <img
                src="/img/logo24.png"
                alt=""
                style={{ width: 32, height: 32, objectFit: "contain" }}
              />
              {!isNarrowPhone && (
                <BrandName name={restaurantSettings.restaurantName} />
              )}
            </button>

            {!isNarrow && navLinks}

            <div className="menu-nav-actions" style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <CustomerThemeSwitch />
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                aria-label="Order history"
                style={{
                  position: "relative",
                  background: "transparent",
                  border: `1px solid ${C.border}`,
                  color: C.muted,
                  borderRadius: 8,
                  width: 40,
                  height: 40,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon d={D.history} size={17} />
                {orderHistory.length > 0 && (
                  <span
                    style={{
                      ...badge,
                      position: "absolute",
                      top: -6,
                      right: -6,
                      background: C.primary,
                      color: C.onPrimary,
                    }}
                  >
                    {orderHistory.length}
                  </span>
                )}
              </button>
              <Button
                variant="primary"
                small
                onClick={() => setDrawerOpen(true)}
              >
                {isNarrowPhone ? "Order" : "My order"}
                {totalItems > 0 && (
                  <span
                    style={{
                      ...badge,
                      background: C.onPrimary,
                      color: C.primary,
                      minWidth: 20,
                      height: 20,
                      fontSize: 11,
                    }}
                  >
                    {totalItems}
                  </span>
                )}
              </Button>
              {!user && !isNarrow && (
                <>
                  <Button small onClick={() => navigate(`/login?returnTo=${encodeURIComponent(getLoginReturnTo())}`)}>Log In</Button>
                  <Button variant="primary" small onClick={() => navigate(`/login?tab=signup&returnTo=${encodeURIComponent(getLoginReturnTo())}`)}>Sign Up</Button>
                </>
              )}
              {user && (
                <>
                  {!isNarrowPhone && (
                    <button
                      type="button"
                      onClick={() => navigate("/my-account")}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "5px 12px 5px 6px",
                        border: `1px solid ${C.border}`,
                        borderRadius: 8,
                        background: "transparent",
                        cursor: "pointer",
                        fontFamily: FONT,
                      }}
                    >
                      <span
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 8,
                          background: C.surfaceAlt,
                          border: `1px solid ${C.borderStrong}`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 10.5,
                          fontWeight: 700,
                          color: C.primary,
                        }}
                      >
                        {initials}
                      </span>
                      <span
                        style={{
                          fontSize: 12.5,
                          fontWeight: 500,
                          color: C.muted,
                          maxWidth: 90,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {customerName.split(" ")[0]}
                      </span>
                    </button>
                  )}
                  {isNarrowPhone && (
                    <Button small onClick={() => navigate("/my-account")}>
                      Account
                    </Button>
                  )}
                  <Button
                    small
                    onClick={() => {
                      void confirmLogout(() => navigate("/"));
                    }}
                  >
                    Log out
                  </Button>
                </>
              )}
            </div>
          </div>
          {/* On narrow screens the links move to their own row */}
          {isNarrow && (
            <div
              style={{
                borderTop: `1px solid ${C.border}`,
                padding: "2px 10px",
                overflowX: "auto",
              }}
            >
              {navLinks}
              {!user && (
                <div style={{ display: "flex", gap: 8, padding: "6px 0" }}>
                  <Button small onClick={() => navigate(`/login?returnTo=${encodeURIComponent(getLoginReturnTo())}`)}>Log In</Button>
                  <Button variant="primary" small onClick={() => navigate(`/login?tab=signup&returnTo=${encodeURIComponent(getLoginReturnTo())}`)}>Sign Up</Button>
                </div>
              )}
            </div>
          )}
        </motion.header>
        <div style={{ height: navHeight }} aria-hidden />

        <motion.main
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.1 }}
          style={{
            maxWidth: 1440,
            margin: "0 auto",
            padding: "clamp(28px,5vw,52px) clamp(16px,4vw,40px) 0",
          }}
        >
          {/* ── Page title and store info ── */}
          <section className="menu-intro">
            <div className="menu-intro-copy">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
                marginBottom: 6,
              }}
            >
              <h1
                style={{
                  fontSize: "clamp(42px,6vw,80px)",
                  fontWeight: 700,
                  margin: 0,
                  letterSpacing: "-0.02em",
                  lineHeight: 1.1,
                }}
              >
                Our menu
              </h1>
              <Badge tone={storeOpen ? "success" : "danger"}>
                {storeOpen ? "Open now" : "Closed"}
              </Badge>
            </div>
            {restaurantSettings.tagline && (
              <p
                style={{
                  fontSize: 14.5,
                  color: C.muted,
                  margin: "8px 0 0",
                  maxWidth: 620,
                  lineHeight: 1.6,
                }}
              >
                {restaurantSettings.tagline}
              </p>
            )}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "6px 20px",
                marginTop: 12,
                fontSize: 12.5,
                color: C.faint,
              }}
            >
              <span>{storeSettingsLoaded ? getHoursLabel(storeSettings, storeNow) : "Store status unavailable"}</span>
              {[
                restaurantSettings.address,
                restaurantSettings.phone,
                restaurantSettings.email,
              ]
                .filter(Boolean)
                .map((v) => (
                  <span key={v}>{v}</span>
                ))}
            </div>
            {!storeOpen && (
              <p style={{ fontSize: 13, color: C.danger, margin: "12px 0 0" }}>
                {STORE_CLOSED_MESSAGE}
              </p>
            )}
            </div>
            <div className="menu-intro-photo" aria-hidden="true" />
          </section>

          {customerNeedsVerification && (
            <EmailVerificationPanel
              email={customerEmail}
              code={verificationCode}
              error={verificationError || ""}
              success={verificationSuccess || ""}
              isVerifying={isVerifyingEmail}
              isResending={isResending}
              onCodeChange={(v) => {
                setVerificationCode(v.replace(/\D/g, "").slice(0, 6));
                setVerificationError(null);
              }}
              onVerify={handleVerifyEmail}
              onResend={handleResendVerification}
            />
          )}
          {deliveryFormOpen && deliveryProfile && <DeliveryRequestForm error={paymentMessage} cart={cart} billing={billing} sauces={sauces} profile={deliveryProfile} onClose={() => setDeliveryFormOpen(false)} onSubmit={requestDelivery} busy={isSubmitting} />}
          <TrackingPanel orders={activeOrders} onRefresh={fetchOrders} />

          {/* ── Category tabs ── */}
          {!loading && !loadError && categories.length > 1 && (
            <div
              role="tablist" aria-label="Menu categories"
              style={{
                display: "flex",
                marginBottom: 28,
                gap: 8,
                padding: "4px 2px 8px",
                overflowX: "auto",
                scrollbarWidth: "none",
              }}
            >
              {categories.map((cat) => {
                const active = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCategory(cat)}
                    style={{
                      borderRadius: 8,
                      background: active ? C.surfaceAlt : "transparent",
                      border: `1px solid ${active ? "#987650" : C.borderStrong}`,
                      cursor: "pointer",
                      fontFamily: FONT,
                      fontSize: 14,
                      fontWeight: active ? 600 : 400,
                      color: active ? C.primary : C.faint,
                      padding: "12px 20px",
                      position: "relative",
                      whiteSpace: "nowrap",
                      transition: "color .2s",
                    }}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}

          {/* ── Product grid ── */}
          {loading ? (
            <div
              style={gridStyle}
            >
              {[...Array(6)].map((_, i) => (
                <SkeletonProductCard key={i} theme="customer" />
              ))}
            </div>
          ) : loadError ? (
            <div style={{ textAlign: "center", padding: "72px 0" }}>
              <p style={{ color: C.muted, fontSize: 14, margin: "0 0 16px" }}>
                We couldn't load the menu. Check your connection and try again.
              </p>
              <Button onClick={() => void loadMenuItems(true)}>
                Try again
              </Button>
            </div>
          ) : displayed.length === 0 ? (
            <p
              style={{
                textAlign: "center",
                padding: "72px 0",
                color: C.faint,
                fontSize: 14,
              }}
            >
              {menuItems.length === 0
                ? "The menu is empty right now. Please check back soon."
                : "No items in this category."}
            </p>
          ) : (
            <div style={gridStyle}>
              <AnimatePresence mode="popLayout">
                {displayed.map((recipe, index) => (
                  <div
                    key={recipe.id}
                    ref={(el: HTMLDivElement | null) => {
                      cardRefs.current[recipe.id] = el;
                    }}
                    style={{ display: "flex", flexDirection: "column" }}
                  >
                    <ProductCard
                      recipe={recipe}
                      index={index}
                      cartQty={
                        cart.filter((c) => c.recipe.id === recipe.id).reduce((sum, entry) => sum + entry.quantity, 0)
                      }
                      highlighted={highlightedId === recipe.id}
                      stockWarning={stockWarningId === recipe.id}
                      onAdd={() => addToCart(recipe)}
                      onChangeQty={(delta) => delta > 0 ? addToCart(recipe) : changeQty(recipe.id, delta)}
                    />
                  </div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </motion.main>

        {/* ── Overlays ── */}
        {testingPayment.modal}
        {includedTarget && <div className="customer-included-selections"><IncludedSelectionModal name={includedTarget.name} config={includedTarget.customizations}
          requireFlavor={includedTarget.requiresSauce} flavors={sauces}
          options={[...menuItems.filter((recipe) => recipe.id !== includedTarget.id).map((recipe) => ({ categoryKey: recipe.includedCategoryKey, kind: recipe.includedKind, id: recipe.id, name: recipe.name, stock: Math.floor(Math.max(0, recipe.stock - cart.filter((entry) => (entry.lineId ?? entry.recipe.id) !== includedEditingId).reduce((sum, entry) => sum + entry.quantity * ((entry.recipe.id === recipe.id ? 1 : 0) + (entry.includedSelections || []).filter((choice) => choice.product_id === recipe.id).reduce((count, choice) => count + choice.qty, 0)), 0)) / (cart.find((entry) => (entry.lineId ?? entry.recipe.id) === includedEditingId)?.quantity || 1)), available: recipe.available })), ...sauces.map((sauce) => ({ ...sauce, stock: 999, available: true }))]}
          onCancel={() => { setIncludedTarget(null); setIncludedEditingId(null); }} onConfirm={(choices, flavorId) => {
            const recipe = includedTarget;
            clearPayment();
            const editing = cart.find((entry) => (entry.lineId ?? entry.recipe.id) === includedEditingId);
            const matching = cart.find((entry) => entry !== editing && entry.recipe.id === recipe.id && entry.selectedFlavorProductId === flavorId && includedKey(entry.includedSelections) === includedKey(choices));
            const total = cart.filter((entry) => entry.recipe.id === recipe.id).reduce((sum, entry) => sum + entry.quantity, 0);
            if (!editing && total >= getEffectiveMaxQuantity(recipe.stock)) { flashStockWarning(recipe.id); return; }
            const quantity = editing?.quantity ?? 1;
            setCart((current) => {
              const remaining = current.filter((entry) => entry !== editing);
              const proposed = [...remaining.filter((entry) => entry !== matching), { recipe, quantity: quantity + (matching?.quantity || 0), includedSelections: choices }];
              if (!fitsCart(proposed)) { flashStockWarning(recipe.id); return current; }
              return matching ? remaining.map((entry) => entry === matching ? { ...entry, quantity: entry.quantity + quantity } : entry)
                : [...remaining, { recipe, quantity, selectedFlavorProductId: flavorId, includedSelections: choices, lineId: editing?.lineId ?? ++nextLineId.current }];
            });
            setIncludedTarget(null);
            setIncludedEditingId(null);
          }} /></div>}
        <AnimatePresence>

        </AnimatePresence>
        <AnimatePresence>
          {drawerOpen && (
            <CartDrawer
              onEditIncluded={(id) => { const entry = cart.find((item) => (item.lineId ?? item.recipe.id) === id); if (entry) { setIncludedTarget(entry.recipe); setIncludedEditingId(id); } }}
              sauces={sauces}
              onSelectSauce={(id, sauceId) => {
                clearPayment();
                setCart((current) => current.map((item) => (item.lineId ?? item.recipe.id) === id ? { ...item, selectedFlavorProductId: sauceId || undefined } : item));
              }}
              cart={cart}
              billing={billing}
              storeOpen={storeOpen}
              stockWarningId={stockWarningId}
              onClose={() => setDrawerOpen(false)}
              onRemove={removeFromCart}
              onChangeQty={changeQty}
              onClear={clearCart}
              onSendPayment={handleSendPayment}
              onVerifyPayment={handleVerifyPayment}
              onPlaceOrder={handlePlaceOrder}
              paymentTestingNotice={testingPayment.notice}
              paymentSession={paymentSession}
              paymentMessage={paymentMessage}
              isSubmitting={isSubmitting}
              selectedPaymentMethod={paymentMethod}
              onPaymentMethodChange={(m) => {
                setPaymentMethod(m);
                clearPayment();
              }}
              onRequestDelivery={() => void openDelivery()}
              onRequestCashTerms={handleRequestCashTerms}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {showCashTerms && (
            <CashTermsModal
              onAccept={() => {
                setShowCashTerms(false);
                void handlePlaceCashOrder();
              }}
              onDecline={() => setShowCashTerms(false)}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {showLoginRequired && (
            <LoginRequiredModal
              onLogin={() => {
                setShowLoginRequired(false);
                navigate(`/login?returnTo=${encodeURIComponent(getLoginReturnTo())}`);
              }}
              onSignUp={() => {
                setShowLoginRequired(false);
                navigate(`/login?tab=signup&returnTo=${encodeURIComponent(getLoginReturnTo())}`);
              }}
              onContinueShopping={() => setShowLoginRequired(false)}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {historyOpen && (
            <HistoryDrawer
              orders={orderHistory}
              menuItems={menuItems}
              onClose={() => setHistoryOpen(false)}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {placed && (
            <OrderPlacedModal
              orderNumber={placed.num}
              cash={placed.cash}
              onClose={() => setPlaced(null)}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

// Landscape cards: two per row on desktop, one on mobile.
const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,275px),1fr))",
  gap: 18,
};
