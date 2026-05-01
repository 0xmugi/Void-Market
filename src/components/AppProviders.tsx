import { useEffect, useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { wagmiConfig } from "@/lib/web3";
import { ensureAnonSession } from "@/lib/anon-auth";
import { DemoModeContext, getDemoFlag, setDemoFlag } from "@/hooks/use-demo-mode";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

export function AppProviders({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [isDemo, setIsDemoState] = useState(getDemoFlag);

  const setIsDemo = (v: boolean) => {
    setIsDemoState(v);
    setDemoFlag(v);
  };

  useEffect(() => {
    ensureAnonSession()
      .catch((e) => console.error("anon session error", e))
      .finally(() => setReady(true));
  }, []);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <DemoModeContext.Provider value={{ isDemo, setIsDemo }}>
        {ready ? children : <BootScreen />}
        <Toaster
          theme="dark"
          position="bottom-right"
          toastOptions={{
            style: {
              background: "var(--surface)",
              border: "1px solid var(--border)",
              color: "var(--foreground)",
              borderRadius: "0px",
              fontFamily: "var(--font-mono)",
              fontSize: "12px",
            },
          }}
        />
        </DemoModeContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function BootScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="text-center font-mono text-xs text-muted-foreground">
        <div className="neon-text mb-2 text-sm">ANON ALPHA</div>
        <div className="blink-cursor">initializing secure channel</div>
      </div>
    </div>
  );
}
