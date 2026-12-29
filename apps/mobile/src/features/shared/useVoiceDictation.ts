import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import {
  abortSpeechRecognition,
  addSpeechEventListener,
  isSpeechRecognitionSupported,
  requestSpeechPermissions,
  startSpeechRecognition,
  stopSpeechRecognition,
} from "../../../modules/diana-speech";
import {
  createDictationSessionController,
  resolveDictationLocale,
  type DictationMergeMode,
  type DictationPhase,
  type DictationSessionController,
} from "./dictationHelpers";

export type UseVoiceDictationOptions = {
  mode: DictationMergeMode;
  value: string;
  onChangeText: (next: string) => void;
  maxLength?: number;
  disabled?: boolean;
};

export type VoiceDictationController = {
  supported: boolean;
  isListening: boolean;
  error: string | null;
  toggle: () => void;
  abort: () => void;
  handleUserEdit: () => void;
  clearError: () => void;
};

export function useVoiceDictation({
  mode,
  value,
  onChangeText,
  maxLength,
  disabled = false,
}: UseVoiceDictationOptions): VoiceDictationController {
  const supported = useMemo(() => isSpeechRecognitionSupported(), []);
  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const valueRef = useRef(value);
  const onChangeTextRef = useRef(onChangeText);
  const modeRef = useRef(mode);
  const maxLengthRef = useRef(maxLength);
  const disabledRef = useRef(disabled);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeTextRef.current = onChangeText;
  }, [onChangeText]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    maxLengthRef.current = maxLength;
  }, [maxLength]);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  const controllerRef = useRef<DictationSessionController | null>(null);

  const getController = useCallback((): DictationSessionController => {
    if (!controllerRef.current) {
      controllerRef.current = createDictationSessionController({
        isSupported: () => supported,
        isDisabled: () => disabledRef.current,
        getValue: () => valueRef.current,
        getMode: () => modeRef.current,
        getMaxLength: () => maxLengthRef.current,
        onChangeText: (next) => {
          onChangeTextRef.current(next);
        },
        requestPermissions: requestSpeechPermissions,
        startNative: () => startSpeechRecognition(Platform.OS === "web" ? { locale: resolveDictationLocale() } : {}),
        stopNative: stopSpeechRecognition,
        abortNative: abortSpeechRecognition,
        onPhaseChange: (nextPhase) => {
          if (mountedRef.current) {
            setPhase(nextPhase);
          }
        },
        onErrorChange: (nextError) => {
          if (mountedRef.current) {
            setError(nextError);
          }
        },
        onStartHaptic: () => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        },
      });
    }
    return controllerRef.current;
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    const controller = getController();
    return addSpeechEventListener((event) => {
      controller.handleSpeechEvent(event);
    });
  }, [getController, supported]);

  useEffect(() => {
    if (!supported) return;
    const controller = getController();
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background") {
        controller.handleAppBackground();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [getController, supported]);

  useEffect(() => {
    if (disabled) {
      controllerRef.current?.abort();
    }
  }, [disabled]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const toggle = useCallback(() => {
    getController().toggle();
  }, [getController]);

  const abort = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const handleUserEdit = useCallback(() => {
    controllerRef.current?.handleUserEdit();
  }, []);

  const clearError = useCallback(() => {
    controllerRef.current?.clearError();
  }, []);

  return {
    supported,
    isListening: phase === "listening" || phase === "stopping",
    error,
    toggle,
    abort,
    handleUserEdit,
    clearError,
  };
}
