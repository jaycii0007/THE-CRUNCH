import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './authcontext';
import '../styles/customer-theme.css';
export const CUSTOMER_THEME_KEY = 'the-crunch.customer-theme';
export function readCustomerTheme(): 'dark' | 'light' {
  try { return localStorage.getItem(CUSTOMER_THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}
export function isCustomerSurface(path: string, role?: string) {
  if (path === '/my-account') return ['customer', 'user'].includes((role || '').toLowerCase());
  return ['/', '/products', '/usersmenu', '/login', '/forgot-password', '/aboutthecrunch'].includes(path);
}
const ThemeContext = createContext({ theme: 'dark', toggle: () => {} });
export function CustomerThemeProvider({children}: {children: ReactNode}) {
  const [theme, setTheme] = useState(readCustomerTheme);
  const {pathname} = useLocation();
  const {user} = useAuth();
  useLayoutEffect(() => {
    if (isCustomerSurface(pathname, user?.role)) document.body.dataset.customerTheme = theme;
    else delete document.body.dataset.customerTheme;
    return () => { delete document.body.dataset.customerTheme; };
  }, [pathname, user?.role, theme]);
  const toggle = () => setTheme(current => {
    const next = current === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(CUSTOMER_THEME_KEY, next); } catch { /* Keep in-memory preference. */ }
    return next;
  });
  return <ThemeContext.Provider value={{theme, toggle}}>{children}</ThemeContext.Provider>;
}
export const useCustomerTheme = () => useContext(ThemeContext);
