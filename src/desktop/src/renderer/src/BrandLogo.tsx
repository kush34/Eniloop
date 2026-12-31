export function BrandLogo({ height = 12 }: { height?: number }) {
  return (
    <svg
      className="brand-logo"
      viewBox="0 0 673 306"
      height={height}
      width={height * 673 / 306}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z" />
    </svg>
  );
}
