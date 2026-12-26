import { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import {
  formatAuthErrorMessage,
  googleSignIn,
  initAuth,
  isPopupDismissedError,
  logout,
} from './lib/auth';
import { SignedOutLanding } from './components/SignedOutLanding';
import { Workspace } from './components/Workspace';

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [localSessionFiles, setLocalSessionFiles] = useState<File[] | null>(null);
  const [inLocalMode, setInLocalMode] = useState(false);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const handleLogin = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setToken(result.accessToken);
      setNeedsAuth(false);
    } catch (err) {
      if (!isPopupDismissedError(err)) {
        console.error('Login failed:', err);
      }
      setAuthNotice(formatAuthErrorMessage(err));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleTokenRefreshed = (signedInUser: User, newToken: string) => {
    setUser(signedInUser);
    setToken(newToken);
    setNeedsAuth(false);
  };

  const handlePickLocalFromLanding = (fileList: FileList | File[]) => {
    const list = Array.from(fileList);
    if (list.length === 0) return;
    setLocalSessionFiles(list);
    setInLocalMode(true);
  };

  const handleExitLocalMode = () => {
    setLocalSessionFiles(null);
    setInLocalMode(false);
  };

  const handleSignOut = async () => {
    if (user) {
      await logout();
    }
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setLocalSessionFiles(null);
    setInLocalMode(false);
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F4F4F6] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 text-[#F2B705] animate-spin" />
        <p className="text-xs text-[#9CA3AF]">Đang kiểm tra phiên đăng nhập...</p>
      </div>
    );
  }

  const hasAuth = !needsAuth && Boolean(user) && Boolean(token);

  if (!hasAuth && !inLocalMode) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        onPickLocalFiles={handlePickLocalFromLanding}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  return (
    <Workspace
      user={user}
      token={token}
      initialLocalFiles={localSessionFiles}
      onConsumeInitialLocalFiles={() => setLocalSessionFiles(null)}
      onRequestGoogleSignIn={handleLogin}
      onTokenRefreshed={handleTokenRefreshed}
      onSignOut={handleSignOut}
      onExitLocalMode={handleExitLocalMode}
    />
  );
}
