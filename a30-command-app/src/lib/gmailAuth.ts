import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  type Auth,
  type User,
} from 'firebase/auth';

const configModules = import.meta.glob<{ default: FirebaseOptions }>('../../firebase-applet-config.json', {
  eager: true,
});
const firebaseConfig = Object.values(configModules)[0]?.default;

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/presentations.readonly',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/meetings.space.readonly',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/classroom.courses.readonly',
];

// Backward compatibility alias
export const GMAIL_SCOPES = WORKSPACE_SCOPES;

let cachedAuth: Auth | null = null;

function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const app =
    getApps().length > 0
      ? getApp()
      : (() => {
          if (!firebaseConfig || !firebaseConfig.apiKey) {
            throw new Error(
              'Firebase nao configurado. Adicione firebase-applet-config.json para usar login Google Workspace.'
            );
          }
          return initializeApp(firebaseConfig);
        })();

  // Avoid indexedDBLocalPersistence (frequent source of DB_TIMEOUT auth/internal-error on
  // Tailscale/HTTPS domains, mobile browsers, and multi-tab locks). Note: OAuth access tokens
  // remain strictly in JS memory regardless of Firebase Auth persistence.
  try {
    cachedAuth = initializeAuth(app, {
      persistence: [browserLocalPersistence, browserSessionPersistence, inMemoryPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    cachedAuth = getAuth(app);
  }
  return cachedAuth;
}

const auth: Auth | null = (() => {
  try {
    return firebaseConfig?.apiKey ? getFirebaseAuth() : null;
  } catch {
    return null;
  }
})();

function buildGoogleProvider(options?: {
  promptMode?: string;
  loginHint?: string | null;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  const customParams: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options?.promptMode) {
    customParams.prompt = options.promptMode;
  }
  if (options?.loginHint) {
    customParams.login_hint = options.loginHint;
  }
  provider.setCustomParameters(customParams);
  return provider;
}

let isSigningIn = false;
// OAuth token stays strictly in JS memory — never stored in localStorage/sessionStorage
let cachedAccessToken: string | null = null;
let lastWorkspaceAuthError: string | null = null;
let nextSignInNeedsConsent = false;

function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/popup-blocked') {
    return 'O navegador bloqueou o pop-up de login do Google. Libere pop-ups para este site ou tente novamente para usar redirecionamento.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'A janela de login Google foi fechada antes de concluir a autorização.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domínio "${host}" não autorizado no Firebase OAuth. Use a URL principal do AI Studio ou adicione "${host}" em Authorized Domains do projeto Firebase (${firebaseConfig?.projectId || 'não configurado'}).`;
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return 'Este ambiente bloqueou pop-ups OAuth; abra o app fora do iframe restrito ou tente via redirecionamento.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Falha de rede ao contatar autenticação Google. Verifique sua conexão e tente novamente.';
  }
  if (msg.includes('DB_TIMEOUT') || (code === 'auth/internal-error' && msg.toUpperCase().includes('DB_TIMEOUT'))) {
    return 'O armazenamento local do navegador (IndexedDB) demorou demais para responder (DB_TIMEOUT). A persistência foi alterada para modo em memória — clique em "Conectar Google" novamente.';
  }
  if (msg.includes('access_denied')) {
    return 'Permissão negada na tela do Google. Se o app estiver em modo Testing no OAuth Consent Screen, confirme que seu e-mail está listado em Test Users.';
  }
  return msg || 'Não foi possível concluir o login com o Google.';
}

export function initGmailAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null, diagnosticError?: string | null) => void
) {
  let unsubscribed = false;
  if (!auth) {
    onAuthFailure?.(null, 'Firebase não configurado (adicione firebase-applet-config.json para login Google Workspace).');
    return () => {
      unsubscribed = true;
    };
  }
  const activeAuth = auth;

  // Check if user is returning from signInWithRedirect fallback
  void getRedirectResult(activeAuth)
    .then((result) => {
      if (unsubscribed || !result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
        lastWorkspaceAuthError = null;
        onAuthSuccess?.(result.user, cachedAccessToken);
      }
    })
    .catch((err) => {
      if (unsubscribed) return;
      lastWorkspaceAuthError = formatFirebaseAuthError(err);
      onAuthFailure?.(activeAuth.currentUser, lastWorkspaceAuthError);
    });

  const unsub = onAuthStateChanged(activeAuth, (user: User | null) => {
    if (unsubscribed) return;
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user, lastWorkspaceAuthError);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null, lastWorkspaceAuthError);
    }
  });

  return () => {
    unsubscribed = true;
    unsub();
  };
}

export async function signInWithGoogleForGmail(options?: {
  forceConsent?: boolean;
  forceAccountSelect?: boolean;
}): Promise<{
  user: User;
  accessToken: string;
}> {
  const activeAuth = getFirebaseAuth();
  const knownEmail = activeAuth.currentUser?.email || null;
  const shouldForceConsent = Boolean(options?.forceConsent || nextSignInNeedsConsent);
  const promptMode = shouldForceConsent
    ? 'consent select_account'
    : options?.forceAccountSelect || !knownEmail
      ? 'select_account'
      : '';
  const provider = buildGoogleProvider({
    promptMode,
    loginHint: promptMode === 'select_account' ? undefined : knownEmail,
  });
  lastWorkspaceAuthError = null;

  try {
    isSigningIn = true;
    const result = await signInWithPopup(activeAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      nextSignInNeedsConsent = true;
      throw new Error(
        'O Google autenticou o usuário, mas não retornou o token OAuth do Workspace. Clique novamente para confirmar as permissões.'
      );
    }
    nextSignInNeedsConsent = false;
    cachedAccessToken = credential.accessToken;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code || '')
        : '';

    // Seamless redirect fallback when popups are blocked on mobile/embedded browsers
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(activeAuth, provider);
      throw new Error('Redirecionando para o login Google... Aguarde o retorno da página.');
    }

    const rawMsg = err instanceof Error ? err.message : String(err || '');
    if (rawMsg.includes('DB_TIMEOUT') || code === 'auth/internal-error') {
      try {
        await setPersistence(activeAuth, inMemoryPersistence);
      } catch {
        // best effort
      }
    }

    const friendly = formatFirebaseAuthError(err);
    lastWorkspaceAuthError = friendly;
    throw new Error(friendly);
  } finally {
    isSigningIn = false;
  }
}

export function getGmailAccessToken(): string | null {
  return cachedAccessToken;
}

export function getLastWorkspaceAuthError(): string | null {
  return lastWorkspaceAuthError;
}

export function clearCachedGmailToken(): void {
  cachedAccessToken = null;
}

export async function logoutGmail(): Promise<void> {
  cachedAccessToken = null;
  lastWorkspaceAuthError = null;
  nextSignInNeedsConsent = false;
  if (auth) await auth.signOut();
}

export async function signInWithAdditionalGoogleScopes(
  scopes: string[],
  options?: { forceConsent?: boolean }
): Promise<{ user: User; accessToken: string }> {
  const activeAuth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const s of scopes) provider.addScope(s);
  const customParams: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options?.forceConsent) {
    customParams.prompt = 'consent select_account';
  } else if (activeAuth.currentUser?.email) {
    customParams.login_hint = activeAuth.currentUser.email;
  } else {
    customParams.prompt = 'select_account';
  }
  provider.setCustomParameters(customParams);

  try {
    isSigningIn = true;
    const result = await signInWithPopup(activeAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'O Google autenticou, mas não retornou o token OAuth para o YouTube. Clique novamente para confirmar as permissões.'
      );
    }
    return { user: result.user, accessToken: credential.accessToken };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code || '')
        : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(activeAuth, provider);
      throw new Error('Redirecionando para autorizar o YouTube... Aguarde o retorno.');
    }
    if (
      (err instanceof Error && err.message.includes('DB_TIMEOUT')) ||
      code === 'auth/internal-error'
    ) {
      try {
        await setPersistence(activeAuth, inMemoryPersistence);
      } catch {
        // best effort
      }
    }
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}
