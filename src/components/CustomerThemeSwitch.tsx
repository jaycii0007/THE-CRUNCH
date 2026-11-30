import { Moon, Sun } from 'lucide-react';
import { useCustomerTheme } from '@/context/customerTheme';
export function CustomerThemeSwitch() {
  const {theme, toggle} = useCustomerTheme();
  return <button type="button" role="switch" aria-label="Light mode" aria-checked={theme === 'light'} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} className="customer-theme-switch" onClick={toggle}>
    <span className="customer-theme-switch-thumb" aria-hidden="true" />
    <Moon size={16} aria-hidden="true" /><Sun size={16} aria-hidden="true" />
  </button>;
}
