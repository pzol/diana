import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Google from "expo-auth-session/providers/google";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import type { AuthUser } from "@diana/contracts";
import {
  exchangeAppleIdentityToken,
  exchangeGoogleIdToken,
  formatAppleFullName,
  getGoogleAuthClientIds,
  type GoogleAuthClientIds,
} from "@/lib/auth/authStore";
import { Button, Text, themedStyles, radius, space, useScheme } from "@/ui";

WebBrowser.maybeCompleteAuthSession();

const useSt = themedStyles(() => ({
  signInButtons: {
    gap: space.sm,
    width: "100%",
  },
  appleButton: {
    width: "100%",
    height: 44,
  },
}));

export function hasConfiguredGoogleClientId(clientIds: GoogleAuthClientIds): boolean {
  if (Platform.OS === "ios") return Boolean(clientIds.iosClientId);
  if (Platform.OS === "android") return Boolean(clientIds.androidClientId);
  return Boolean(clientIds.webClientId);
}

export function useAppleSignInAvailable(): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let active = true;
    void AppleAuthentication.isAvailableAsync()
      .then((res) => {
        if (active) setAvailable(res);
      })
      .catch(() => {
        if (active) setAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return available;
}

function isAppleCancelError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "ERR_REQUEST_CANCELED"
  );
}

export function AppleSignInButton({
  disabled,
  mode = "signin",
  onSuccess,
  onError,
}: {
  disabled: boolean;
  mode?: "signin" | "link";
  onSuccess: (user: AuthUser) => void;
  onError: (message: string) => void;
}) {
  const st = useSt();
  const scheme = useScheme();
  const [exchanging, setExchanging] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handlePress = async () => {
    if (disabled || exchanging) return;
    onError("");
    setExchanging(true);
    try {
      const randomBytes = await Crypto.getRandomBytesAsync(32);
      const rawNonce = Array.from(randomBytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);

      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      });

      if (!credential.identityToken) {
        if (mountedRef.current) {
          onError("Apple sign-in did not return an identity token.");
        }
        return;
      }

      const user = await exchangeAppleIdentityToken(
        {
          identityToken: credential.identityToken,
          rawNonce,
          fullName: formatAppleFullName(credential.fullName),
        },
        { mode },
      );

      if (mountedRef.current) {
        onSuccess(user);
      }
    } catch (err: unknown) {
      if (isAppleCancelError(err)) {
        return;
      }
      if (mountedRef.current) {
        onError(err instanceof Error ? err.message : "Apple sign-in failed.");
      }
    } finally {
      if (mountedRef.current) {
        setExchanging(false);
      }
    }
  };

  const isDisabled = disabled || exchanging;

  if (mode === "link") {
    return (
      <Button
        title="Link Apple account"
        variant="secondary"
        size="sm"
        fullWidth
        loading={exchanging}
        disabled={isDisabled}
        onPress={() => void handlePress()}
      />
    );
  }

  return (
    <AppleAuthentication.AppleAuthenticationButton
      buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
      buttonStyle={
        scheme === "dark"
          ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
          : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
      }
      cornerRadius={radius.md}
      pointerEvents={isDisabled ? "none" : "auto"}
      style={[st.appleButton, isDisabled ? { opacity: 0.6 } : null]}
      onPress={() => void handlePress()}
    />
  );
}

export function GoogleSignInButton({
  clientIds,
  disabled,
  mode = "signin",
  title = "Sign in with Google",
  variant = "primary",
  size = "md",
  fullWidth = true,
  onSuccess,
  onError,
}: {
  clientIds: GoogleAuthClientIds;
  disabled: boolean;
  mode?: "signin" | "link";
  title?: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  fullWidth?: boolean;
  onSuccess: (user: AuthUser) => void;
  onError: (message: string) => void;
}) {
  const [exchanging, setExchanging] = useState(false);
  const mountedRef = useRef(true);
  const handledResponseRef = useRef<unknown>(null);

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: clientIds.webClientId,
    androidClientId: clientIds.androidClientId,
    iosClientId: clientIds.iosClientId,
    selectAccount: true,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!response || response === handledResponseRef.current) return;
    handledResponseRef.current = response;

    if (response.type === "error") {
      onError(response.error?.message || "Google sign-in failed.");
      return;
    }

    if (response.type !== "success") return;

    const idToken = response.authentication?.idToken ?? response.params?.id_token;
    if (!idToken) {
      onError("Google sign-in did not return an ID token.");
      void Promise.resolve().then(() => {
        if (mountedRef.current) {
          setExchanging(false);
        }
      });
      return;
    }

    void exchangeGoogleIdToken(idToken, { mode })
      .then((user) => {
        if (mountedRef.current) {
          onSuccess(user);
        }
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          onError(err instanceof Error ? err.message : "Google sign-in failed.");
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setExchanging(false);
        }
      });
  }, [response, mode, onSuccess, onError]);

  const handlePress = () => {
    onError("");
    setExchanging(true);
    void promptAsync()
      .then((result) => {
        if (mountedRef.current && result.type !== "success") {
          setExchanging(false);
        }
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          setExchanging(false);
          onError(err instanceof Error ? err.message : "Unable to start Google sign-in.");
        }
      });
  };

  return (
    <Button
      title={title}
      variant={variant}
      size={size}
      fullWidth={fullWidth}
      loading={exchanging}
      disabled={disabled || !request || exchanging}
      onPress={handlePress}
    />
  );
}

export function AuthSignInButtons({
  disabled = false,
  size = "md",
  restrictProvider,
  onSuccess,
  onError,
}: {
  disabled?: boolean;
  size?: "sm" | "md";
  restrictProvider?: "apple" | "google";
  onSuccess: (user: AuthUser) => void;
  onError: (message: string) => void;
}) {
  const st = useSt();
  const clientIds = getGoogleAuthClientIds();
  const canSignInWithGoogle = hasConfiguredGoogleClientId(clientIds);
  const appleSignInAvailable = useAppleSignInAvailable();
  const showApple =
    (!restrictProvider || restrictProvider === "apple") && Platform.OS === "ios" && appleSignInAvailable;
  const showGoogle = !restrictProvider || restrictProvider === "google";

  return (
    <View style={st.signInButtons}>
      {showApple ? <AppleSignInButton disabled={disabled} onSuccess={onSuccess} onError={onError} /> : null}
      {showGoogle ? (
        canSignInWithGoogle ? (
          <GoogleSignInButton
            clientIds={clientIds}
            size={size}
            disabled={disabled}
            onSuccess={onSuccess}
            onError={onError}
          />
        ) : (
          <>
            <Button title="Sign in with Google" variant="secondary" size={size} fullWidth disabled onPress={() => {}} />
            <Text variant="caption" color="textSubtle" align="center">
              Configure EXPO_PUBLIC_GOOGLE_*_CLIENT_ID to enable Google Sign-In
            </Text>
          </>
        )
      ) : null}
    </View>
  );
}
