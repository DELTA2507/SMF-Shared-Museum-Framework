export const siteConfig = {
  name: "Shared Museum Framework",
  shortName: "SMF",
  description:
    "A shared space for preserving the stories, objects, and ideas that shape our communities.",
  logo: "/brand/smf-mark.svg",
  favicon: "/brand/smf-mark.svg",
  theme: {
    colors: {
      primary: "#233c35",
      secondary: "#d6c7a7",
      accent: "#b85c38",
      background: "#f5f2eb",
      surface: "#fffdf8",
      text: "#1e2925",
      muted: "#68736d",
      border: "#dedbd2",
    },
  },
  typography: {
    body: "'Avenir Next', Avenir, 'Segoe UI', sans-serif",
    display: "'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Georgia, serif",
    localFonts: [] as Array<{
      family: string;
      source: string;
      weight?: string;
      style?: string;
    }>,
  },
  navigation: [
    { label: "Home", href: "/" },
    { label: "Collections", href: "/collections/" },
  ],
  presentation: {
    variants: {
      hero: ["editorial"],
      entryCard: ["image-top"],
      collection: ["grid"],
      gallery: ["mosaic"],
      entryDetail: ["reading"],
    },
    defaults: {
      hero: "editorial",
      entryCard: "image-top",
      collection: "grid",
      gallery: "mosaic",
      entryDetail: "reading",
    },
  },
} as const;

export type SiteConfig = typeof siteConfig;
export type ColorRole = keyof typeof siteConfig.theme.colors;

export function themeStyle(): string {
  return Object.entries(siteConfig.theme.colors)
    .map(([role, value]) => `--color-${role}: ${value}`)
    .join("; ");
}

export function localFontCss(): string {
  return siteConfig.typography.localFonts
    .map(
      ({ family, source, weight = "400", style = "normal" }) =>
        `@font-face{font-family:"${family}";src:url("${source}") format("woff2");font-weight:${weight};font-style:${style};font-display:swap}`,
    )
    .join("\n");
}

export function typographyStyle(): string {
  return `--font-body: ${siteConfig.typography.body}; --font-display: ${siteConfig.typography.display}`;
}
