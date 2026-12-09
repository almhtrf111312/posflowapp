import { useEffect, useState, useRef, useCallback } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLocation } from 'react-router-dom';
import { showToast } from '@/lib/toast-config';
import { Capacitor } from '@capacitor/core';
import { handleAppBack } from '@/lib/back-button';

export function ExitConfirmDialog() {
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [backPressCount, setBackPressCount] = useState(0);
  const location = useLocation();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backPressCountRef = useRef(0);

  // Keep ref in sync with state for use in listener callback
  useEffect(() => {
    backPressCountRef.current = backPressCount;
  }, [backPressCount]);

  const handleBackPress = useCallback(() => {
    if (backPressCountRef.current === 0) {
      setBackPressCount(1);
      showToast.warning('اضغط مرة أخرى للخروج من التطبيق');
      
      // Reset counter after 2 seconds
      timerRef.current = setTimeout(() => {
        setBackPressCount(0);
      }, 2000);
    } else {
      setShowExitDialog(true);
      setBackPressCount(0);
      if (timerRef.current) clearTimeout(timerRef.current);
    }
  }, []);

  useEffect(() => {
    const isMainRoute = location.pathname === '/' || location.pathname === '/pos';
    let listenerHandle: { remove: () => Promise<void> } | null = null;

    // Setup Capacitor back button listener for native platforms
    const setupCapacitorBackButton = async () => {
      if (Capacitor.isNativePlatform()) {
        try {
          listenerHandle = await (await import('@capacitor/app')).App.addListener('backButton', ({ canGoBack }) => {
            // Owner 2026-12-08: Back closes the top open window (dialog, sheet, menu, list — the cart sheet too), or lets a
            // screen that handles Back itself (purchase invoice page, mobile side menu) do it; only then navigation/exit.
            // Round 4 (2026-12-09): this runs BEFORE the 2 s suppression below, which only guards the exit prompt; it used to
            // swallow Back entirely, so the cart reopened within 2 s of closing it (or a sale) did not close on Back.
            if (handleAppBack()) return;

            // 🛡️ إذا كان هناك كبت نشط (مثل إغلاق سلة أو إتمام عملية بيع)، لا نظهر إشعار الخروج
            if ((window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil && Date.now() < (window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil) {
              return;
            }

            // 🛡️ نافذة مخصصة أخرى مفتوحة بلا معالج رجوع (مثل إعداد رمز القفل): لا تنقل ولا تظهر إشعار الخروج
            const hasOpenModal = document.querySelector('[role="dialog"], [role="alertdialog"]');
            if (hasOpenModal) {
              return;
            }

            if (sessionStorage.getItem('posflow_cart_open') === '1' || localStorage.getItem('posflow_cart_open') === '1') {
              return;
            }

            // If on main route and can't go back, handle exit
            if (isMainRoute || !canGoBack) {
              handleBackPress();
            } else {
              // Allow normal back navigation on other routes
              window.history.back();
            }
          });
        } catch (error) {
          console.error('Failed to setup Capacitor back button listener:', error);
        }
      }
    };

    setupCapacitorBackButton();

    // Handle browser back button (popstate event) for web
    const handlePopState = (event: PopStateEvent) => {
      if (!isMainRoute) return;
      
      // 🛡️ إذا كان هناك كبت نشط (مثل إغلاق سلة أو إتمام عملية بيع)، لا نظهر إشعار الخروج
      if ((window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil && Date.now() < (window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil) {
        return;
      }

      // 🛡️ إذا كان التراجع ناتجاً عن إغلاق سلة أو نافذة منبثقة، نتجاهله ولا نظهر إشعار الخروج
      if (
        event.state?.posCartOpen ||
        window.history.state?.posCartOpen ||
        sessionStorage.getItem('posflow_cart_open') === '1' ||
        localStorage.getItem('posflow_cart_open') === '1' ||
        document.querySelector('[data-state="open"], [role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }

      event.preventDefault();
      window.history.pushState(null, '', window.location.href);
      // على الويب لا يوجد "خروج من التطبيق": نُبقي المستخدم في الصفحة بصمت بدل إظهار رسالة Android
      if (Capacitor.isNativePlatform()) handleBackPress();
    };

    // Push initial state to enable popstate handling (web only)
    if (!Capacitor.isNativePlatform()) {
      window.history.pushState(null, '', window.location.href);
      window.addEventListener('popstate', handlePopState);
    }

    return () => {
      if (!Capacitor.isNativePlatform()) {
        window.removeEventListener('popstate', handlePopState);
      }
      listenerHandle?.remove();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [location.pathname, handleBackPress]);

  const handleConfirmExit = async () => {
    setShowExitDialog(false);
    
    // Use Capacitor App.exitApp() for native platforms
    if (Capacitor.isNativePlatform()) {
      try {
        await (await import('@capacitor/app')).App.exitApp();
      } catch (error) {
        console.error('Failed to exit app:', error);
      }
      return;
    }
    
    // Fallback for web browsers
    window.close();
    
    // If window.close() doesn't work, go back in history
    window.history.go(-2);
  };

  return (
    <AlertDialog open={showExitDialog} onOpenChange={setShowExitDialog}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>تأكيد الخروج</AlertDialogTitle>
          <AlertDialogDescription>
            هل أنت متأكد من رغبتك في الخروج من التطبيق؟
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel>إلغاء</AlertDialogCancel>
          <AlertDialogAction onClick={handleConfirmExit} className="bg-destructive hover:bg-destructive/90">
            خروج
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
