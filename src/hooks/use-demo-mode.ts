import { createContext, useContext } from "react";

export interface DemoModeCtx {
  isDemo: boolean;
  setIsDemo: (v: boolean) => void;
}

export const DemoModeContext = createContext<DemoModeCtx>({
  isDemo: false,
  setIsDemo: () => {},
});

export function useDemoMode() {
  return useContext(DemoModeContext);
}

const STORAGE_KEY = "void_demo_mode";

export function getDemoFlag(): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(STORAGE_KEY) === "1";
}

export function setDemoFlag(v: boolean) {
  if (typeof window === "undefined") return;
  if (v) localStorage.setItem(STORAGE_KEY, "1");
  else localStorage.removeItem(STORAGE_KEY);
}
