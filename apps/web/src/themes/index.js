// Theme definitions for Hylo
// foreground-muted is the colour for secondary text (meta lines, hints, timestamps):
// tuned per theme and mode to at least 4.5:1 against background, midground, card and
// the context menu background (WCAG AA, D75), which foreground at 50 or 60 percent
// opacity doesn't reach.
// src/themes/contrast.test.js checks every theme.
export const baseTheme = {
  // Light mode reads as warm paper: every neutral shares a warm hue (~30-42) so
  // nothing cool-grey sits against the warm surfaces, and mid-tones keep a little
  // chroma instead of going flat grey — that combination is what looked dingy.
  light: {
    darkening: '28 18% 7%',
    background: '36 46% 90%',
    'context-menu-background': '36 48% 96%',
    midground: '38 55% 96%',
    foreground: '28 16% 11%',
    'foreground-muted': '28 16% 39%',
    selected: '145 50% 62%',
    card: '40 66% 99%',
    'card-foreground': '28 16% 14%',
    popover: '40 55% 99%',
    'popover-foreground': '28 16% 11%',
    primary: '38 44% 94%',
    'primary-foreground': '0 0% 0%',
    secondary: '196 100% 50%',
    'secondary-foreground': '0 0% 100%',
    muted: '38 38% 93%',
    'muted-foreground': '32 18% 40%',
    accent: '21 79% 63%',
    'accent-foreground': '0 0 100%',
    destructive: '0 84.2% 60.2%',
    'destructive-foreground': '0 0% 98%',
    error: '0 84.2% 60.2%',
    'error-foreground': '0 0% 98%',
    focus: '203 70% 56%',
    border: '34 16% 83%',
    input: '40 50% 99%',
    ring: '28 16% 11%',
    'theme-background': '28 26% 10%',
    'theme-highlight': '32 30% 12%',
    chats: '197 100% 69%',
    discussions: '197 100% 45%',
    events: '357 99% 64%',
    offers: '167 100% 39%',
    projects: '30 100% 49%',
    proposals: '258 38% 47%',
    requests: '167 100% 39%',
    resources: '50 100% 51%',
    members: '315 51% 57%'
  },
  dark: {
    darkening: '39 2% 0%',
    background: '39 3% 18%',
    'context-menu-background': '39 3% 20%',
    midground: '39 3% 22%',
    foreground: '40 100% 99%',
    'foreground-muted': '40 20% 67%',
    card: '39 3% 25%',
    'card-foreground': '40 100% 99%',
    popover: '240 10% 3.9%',
    'popover-foreground': '0 0% 98%',
    primary: '190 7% 20%',
    'primary-foreground': '40 100% 99%',
    secondary: '169 44% 48%',
    'secondary-foreground': '0 0% 98%',
    selected: '145 40% 45%',
    muted: '240 3.7% 15.9%',
    'muted-foreground': '240 5% 64.9%',
    accent: '21 79% 63%',
    'accent-foreground': '0 0% 98%',
    destructive: '0 86.8% 59.6%',
    'destructive-foreground': '0 0% 98%',
    error: '0 84.2% 60.2%',
    errorForeground: '0 0% 98%',
    focus: '203 65% 50%',
    border: '240 3.7% 15.9%',
    input: '200 2.7% 8.9%',
    ring: '240 4.9% 83.9%',
    'theme-background': '39 2% 8%',
    'theme-highlight': '39 2% 8%',
    chats: '197 100% 69%',
    discussions: '197 100% 45%',
    events: '357 99% 64%',
    offers: '167 100% 39%',
    projects: '30 100% 49%',
    proposals: '258 38% 47%',
    requests: '167 100% 39%',
    resources: '50 100% 51%',
    members: '315 51% 57%'
  }
}

export const forestTheme = {
  light: {
    ...baseTheme.light,
    darkening: '120 15% 3%',
    background: '120 15% 92%',
    'context-menu-background': '135 35% 88%',
    midground: '135 25% 93%',
    foreground: '95 10% 10%',
    'foreground-muted': '95 10% 38%',
    primary: '95 30% 95%',
    secondary: '120 15% 45%',
    accent: '43 74% 49%',
    selected: '140 55% 45%',
    focus: '45 80% 45%',
    card: '120 10% 98%',
    'card-foreground': '95 10% 10%',
    muted: '95 10% 90%',
    'muted-foreground': '95 10% 40%',
    'theme-background': '144 20% 4%',
    'theme-highlight': '144 64% 20%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '95 20% 2%',
    background: '120 20% 14%',
    'context-menu-background': '144 25% 16%',
    midground: '144 15% 15%',
    foreground: '95 10% 90%',
    'foreground-muted': '95 10% 67%',
    primary: '95 10% 14%',
    secondary: '120 20% 25%',
    accent: '35 80% 55%',
    selected: '140 55% 35%',
    focus: '45 75% 50%',
    card: '120 15% 23%',
    'card-foreground': '95 10% 90%',
    muted: '95 15% 18%',
    'muted-foreground': '95 10% 60%',
    'theme-background': '144 20% 4%',
    'theme-highlight': '144 64% 20%'
  }
}

export const oceanTheme = {
  light: {
    ...baseTheme.light,
    darkening: '187 25% 3%',
    background: '187 16% 92%',
    'context-menu-background': '187 55% 88%',
    midground: '187 60% 96%',
    foreground: '200 30% 10%',
    'foreground-muted': '200 20% 39%',
    primary: '200 40% 98%',
    secondary: '220 40% 45%',
    accent: '5 90% 72%',
    selected: '175 50% 45%',
    focus: '185 70% 45%',
    card: '185 15% 98%',
    'card-foreground': '185 30% 10%',
    muted: '185 15% 90%',
    'muted-foreground': '185 20% 40%',
    'theme-background': '190 20% 8%',
    'theme-highlight': '185 95% 14%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '187 30% 2%',
    background: '187 25% 14%',
    'context-menu-background': '187 55% 16%',
    midground: '187 30% 18%',
    foreground: '187 10% 90%',
    'foreground-muted': '187 10% 68%',
    primary: '200 15% 15%',
    secondary: '220 40% 25%',
    accent: '5 100% 72%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '170 75% 32%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '170 75% 40%',
    focus: '185 65% 50%',
    card: '187 20% 23%',
    'card-foreground': '200 10% 90%',
    muted: '187 25% 18%',
    'muted-foreground': '200 15% 60%',
    'theme-background': '187 20% 6%',
    'theme-highlight': '185 95% 14%'
  }
}

export const desertTheme = {
  light: {
    ...baseTheme.light,
    darkening: '30 40% 4%',
    background: '35 50% 92%',
    'context-menu-background': '42 55% 88%',
    midground: '42 50% 96%',
    foreground: '35 35% 10%',
    'foreground-muted': '35 20% 38%',
    primary: '35 40% 97%',
    secondary: '25 45% 45%',
    accent: '15 60% 55%',
    selected: '155 51% 62%',
    focus: '190 60% 45%',
    card: '42 20% 98%',
    'card-foreground': '35 35% 10%',
    muted: '35 20% 90%',
    'muted-foreground': '35 25% 40%',
    'theme-background': '35 50% 8%',
    'theme-highlight': '42 23% 36%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '25 20% 3%',
    background: '25 14% 14%',
    'context-menu-background': '32 15% 16%',
    midground: '42 14% 18%',
    foreground: '42 10% 90%',
    'foreground-muted': '42 10% 67%',
    primary: '35 10% 13%',
    secondary: '25 45% 25%',
    accent: '15 60% 55%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '155 51% 37%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '155 51% 42%',
    focus: '190 55% 50%',
    card: '42 15% 23%',
    'card-foreground': '42 10% 90%',
    muted: '42 30% 18%',
    'muted-foreground': '25 20% 60%',
    'theme-background': '25 20% 6%',
    'theme-highlight': '42 23% 22%'
  }
}

export const snowTheme = {
  light: {
    ...baseTheme.light,
    darkening: '210 15% 4%',
    background: '210 10% 95%',
    'context-menu-background': '210 42% 92%',
    midground: '210 56% 98%',
    foreground: '210 20% 10%',
    'foreground-muted': '210 20% 42%',
    primary: '210 50% 94%',
    secondary: '200 30% 85%',
    accent: '35 70% 50%',
    selected: '200 80% 65%',
    focus: '180 70% 55%',
    card: '210 5% 100%',
    'card-foreground': '210 20% 10%',
    muted: '210 10% 92%',
    'muted-foreground': '210 15% 40%',
    'theme-background': '210 15% 8%',
    'theme-highlight': '199 86% 28%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '210 20% 3%',
    background: '210 15% 15%',
    'context-menu-background': '210 32% 18%',
    midground: '210 25% 18%',
    foreground: '210 10% 95%',
    'foreground-muted': '210 10% 67%',
    primary: '210 10% 15%',
    secondary: '200 30% 30%',
    accent: '35 90% 55%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '199 95% 42%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '199 95% 50%',
    focus: '220 65% 55%',
    card: '210 10% 23%',
    'card-foreground': '210 10% 95%',
    muted: '210 15% 20%',
    'muted-foreground': '210 10% 70%',
    'theme-background': '210 20% 7%',
    'theme-highlight': '199 86% 28%'
  }
}

export const jungleTheme = {
  light: {
    ...baseTheme.light,
    darkening: '155 35% 3%',
    background: '155 35% 92%',
    'context-menu-background': '155 50% 88%',
    midground: '155 40% 96%',
    foreground: '150 45% 10%',
    'foreground-muted': '150 20% 36%',
    primary: '150 60% 95%',
    secondary: '160 55% 45%',
    accent: '346 80% 60%',
    selected: '150 65% 45%',
    focus: '180 60% 40%',
    card: '150 30% 98%',
    'card-foreground': '150 45% 10%',
    muted: '150 30% 90%',
    'muted-foreground': '150 35% 40%',
    'theme-background': '155 40% 8%',
    'theme-highlight': '331 38% 32%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '150 40% 2%',
    background: '150 40% 12%',
    'context-menu-background': '155 55% 14%',
    midground: '155 67% 14%',
    foreground: '150 10% 90%',
    'foreground-muted': '150 10% 68%',
    primary: '150 10% 15%',
    secondary: '160 55% 25%',
    accent: '346 80% 60%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '150 75% 33%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '150 75% 35%',
    focus: '180 55% 45%',
    card: '150 34% 21%',
    'card-foreground': '150 10% 90%',
    muted: '150 40% 18%',
    'muted-foreground': '150 30% 60%',
    'theme-background': '150 45% 5%',
    'theme-highlight': '331 38% 20%'
  }
}

export const blossomTheme = {
  light: {
    ...baseTheme.light,
    darkening: '270 20% 4%',
    background: '270 25% 93%',
    'context-menu-background': '280 35% 90%',
    midground: '270 30% 97%',
    foreground: '270 25% 12%',
    'foreground-muted': '270 20% 44%',
    primary: '270 30% 95%',
    secondary: '240 45% 60%',
    accent: '35 95% 60%',
    selected: '280 50% 70%',
    focus: '200 55% 50%',
    card: '270 20% 98%',
    'card-foreground': '270 25% 12%',
    muted: '270 18% 90%',
    'muted-foreground': '270 20% 45%',
    'theme-background': '270 30% 8%',
    'theme-highlight': '265 70% 55%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '270 25% 2%',
    background: '270 22% 15%',
    'context-menu-background': '280 30% 18%',
    midground: '270 28% 19%',
    foreground: '270 15% 92%',
    'foreground-muted': '270 15% 65%',
    primary: '270 18% 16%',
    secondary: '240 40% 40%',
    accent: '35 95% 60%',
    selected: '280 45% 55%',
    focus: '200 50% 55%',
    card: '270 20% 22%',
    'card-foreground': '270 15% 92%',
    muted: '270 22% 19%',
    'muted-foreground': '270 18% 62%',
    'theme-background': '270 28% 6%',
    'theme-highlight': '265 70% 55%'
  }
}

export const fallTheme = {
  light: {
    ...baseTheme.light,
    darkening: '25 40% 4%',
    background: '25 55% 90%',
    'context-menu-background': '22 60% 82%',
    midground: '25 52% 94%',
    foreground: '12 35% 12%',
    'foreground-muted': '12 20% 36%',
    primary: '35 50% 93%',
    secondary: '25 58% 45%',
    accent: '15 90% 50%',
    selected: '50 75% 60%',
    focus: '200 45% 45%',
    card: '35 30% 97%',
    'card-foreground': '12 35% 12%',
    muted: '35 30% 87%',
    'muted-foreground': '25 35% 42%',
    'theme-background': '12 45% 10%',
    'theme-highlight': '25 75% 40%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '12 35% 3%',
    background: '5 35% 16%',
    'context-menu-background': '5 45% 20%',
    midground: '5 40% 20%',
    foreground: '35 20% 90%',
    'foreground-muted': '35 20% 61%',
    primary: '5 45% 18%',
    secondary: '5 60% 30%',
    accent: '15 85% 50%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '50 75% 33%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '50 75% 50%',
    focus: '200 40% 50%',
    card: '20 26% 21%',
    'card-foreground': '35 20% 90%',
    muted: '20 28% 18%',
    'muted-foreground': '25 25% 58%',
    'theme-background': '12 38% 7%',
    'theme-highlight': '20 55% 30%'
  }
}

export const stoneTheme = {
  light: {
    ...baseTheme.light,
    darkening: '0 0% 4%',
    background: '0 0% 92%',
    'context-menu-background': '0 0% 84%',
    midground: '0 0% 96%',
    foreground: '0 0% 10%',
    'foreground-muted': '0 0% 36%',
    primary: '0 0% 94%',
    secondary: '0 0% 50%',
    accent: '10 55% 60%',
    selected: '165 30% 55%',
    focus: '235 25% 50%',
    card: '0 0% 98%',
    'card-foreground': '0 0% 10%',
    muted: '0 0% 90%',
    'muted-foreground': '0 0% 45%',
    'theme-background': '0 0% 8%',
    'theme-highlight': '0 0% 3%'
  },
  dark: {
    ...baseTheme.dark,
    darkening: '0 0% 2%',
    background: '0 0% 13%',
    'context-menu-background': '0 0% 16%',
    midground: '0 0% 18%',
    foreground: '0 0% 92%',
    'foreground-muted': '0 0% 64%',
    primary: '0 0% 15%',
    secondary: '0 0% 38%',
    accent: '10 50% 55%',
    // A fill behind text: dark enough for this theme's text to read on it (3:1)
    selected: '165 35% 42%',
    // Text in the selected colour keeps the lighter shade, which reads on the background
    'selected-text': '165 35% 45%',
    focus: '235 20% 48%',
    card: '0 0% 21%',
    'card-foreground': '0 0% 92%',
    muted: '0 0% 18%',
    'muted-foreground': '0 0% 60%',
    'theme-background': '0 0% 6%',
    'theme-highlight': '0 0% 28%'
  }
}

export const themes = {
  default: baseTheme,
  stone: stoneTheme,
  forest: forestTheme,
  ocean: oceanTheme,
  desert: desertTheme,
  snow: snowTheme,
  jungle: jungleTheme,
  blossom: blossomTheme,
  fall: fallTheme
}

export const defaultTheme = 'default'
