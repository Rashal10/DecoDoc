import { useTheme } from "../../lib/theme";
import { cn } from "../../lib/utils";

type DecoDocLogoProps = {
  variant?: "horizontal" | "mark";
  className?: string;
};

export function DecoDocLogo({ variant = "horizontal", className }: DecoDocLogoProps) {
  const suffix = useTheme() === "dark" ? "-dark" : "";

  return (
    <img
      className={cn("block h-7 w-auto", className)}
      width={variant === "mark" ? 128 : 794}
      height={variant === "mark" ? 128 : 144}
      src={`/images/decodoc-${variant}${suffix}.svg`}
      alt="DecoDoc"
      draggable={false}
    />
  );
}
