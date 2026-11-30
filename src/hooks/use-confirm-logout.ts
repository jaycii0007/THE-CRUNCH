import { useRef } from 'react';
import { useAuth } from '@/context/authcontext';
import { useConfirm } from '@/lib/NotificationContext';
export function useConfirmLogout() {
  const {logout} = useAuth();
  const confirm = useConfirm();
  const pending = useRef(false);
  return async (afterLogout: () => void) => {
    if (pending.current) return;
    pending.current = true;
    try {
      if (await confirm({title: 'Log out?', message: 'Are you sure you want to log out of your account?', cancelLabel: 'Cancel', confirmLabel: 'Log Out', required: true})) {
        logout();
        afterLogout();
      }
    } finally { pending.current = false; }
  };
}
