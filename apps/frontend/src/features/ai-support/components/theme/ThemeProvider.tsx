import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useTheme as useOpsTheme } from "../../../../theme/ThemeContext";

type Theme = "dark" | "light";

type ThemeCtx = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggle: () => void;
};

const Ctx = createContext<ThemeCtx>({
  theme: "dark",
  setTheme: () => {},
  toggle: () => {},
});

/**
 * Adapts the Operations Console ThemeContext into the shape the AI Support
 * Center screens expect. The AI Support Center is a full-screen window, but it
 * still follows the console theme and shares its toggle instead of mutating
 * the document theme and localStorage on its own.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { theme, setTheme, toggleTheme } = useOpsTheme();

  const value = useMemo<ThemeCtx>(
    () => ({ theme, setTheme, toggle: toggleTheme }),
    [theme, setTheme, toggleTheme],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}
