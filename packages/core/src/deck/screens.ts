import { importHtml } from '../html/import.ts';
import { insertImported } from '../editing/insert.ts';
import { OpError } from '../model/ops.ts';
import type { DocReader, Transaction } from '../model/transaction.ts';
import { nextBoardSpot, slideRoles, type SlideRoles } from './layouts.ts';

/**
 * OpenPaper fork extension: app design.
 *
 * Frame size presets (phones, tablets, desktops, slides, social posts, print), app screens started
 * from templates in the file's design tokens, and prototype links: a layer that goes to another
 * artboard when clicked in the show (Present), so a page of screens plays as a clickable prototype.
 */

export interface DevicePreset {
  id: string;
  group: 'Phone' | 'Tablet' | 'Desktop' | 'Slides' | 'Social' | 'Print';
  name: string;
  width: number;
  height: number;
}

export const DEVICE_PRESETS: DevicePreset[] = [
  { id: 'iphone-16', group: 'Phone', name: 'iPhone 16 / 16 Pro', width: 393, height: 852 },
  { id: 'iphone-16-pro-max', group: 'Phone', name: 'iPhone 16 Pro Max', width: 440, height: 956 },
  { id: 'iphone-se', group: 'Phone', name: 'iPhone SE', width: 375, height: 667 },
  { id: 'android', group: 'Phone', name: 'Android (Pixel 9)', width: 412, height: 915 },
  { id: 'android-compact', group: 'Phone', name: 'Android compact', width: 360, height: 800 },
  { id: 'ipad-mini', group: 'Tablet', name: 'iPad mini', width: 744, height: 1133 },
  { id: 'ipad-11', group: 'Tablet', name: 'iPad Pro 11"', width: 834, height: 1194 },
  { id: 'ipad-13', group: 'Tablet', name: 'iPad Pro 13"', width: 1032, height: 1376 },
  { id: 'laptop', group: 'Desktop', name: 'Laptop', width: 1280, height: 800 },
  { id: 'desktop', group: 'Desktop', name: 'Desktop', width: 1440, height: 900 },
  { id: 'desktop-hd', group: 'Desktop', name: 'Desktop HD', width: 1920, height: 1080 },
  { id: 'slide-16-9', group: 'Slides', name: 'Slide 16:9', width: 1920, height: 1080 },
  { id: 'slide-4-3', group: 'Slides', name: 'Slide 4:3', width: 1440, height: 1080 },
  { id: 'instagram-post', group: 'Social', name: 'Instagram post 4:5', width: 1080, height: 1350 },
  { id: 'instagram-square', group: 'Social', name: 'Square post', width: 1080, height: 1080 },
  { id: 'story', group: 'Social', name: 'Story / Reels / Shorts', width: 1080, height: 1920 },
  { id: 'youtube-thumbnail', group: 'Social', name: 'YouTube thumbnail', width: 1280, height: 720 },
  { id: 'a4', group: 'Print', name: 'A4', width: 794, height: 1123 },
  { id: 'letter', group: 'Print', name: 'US Letter', width: 816, height: 1056 },
];

export const SCREEN_TEMPLATES = [
  { id: 'home', label: 'Home' },
  { id: 'list', label: 'List' },
  { id: 'detail', label: 'Detail' },
  { id: 'sign-in', label: 'Sign in' },
  { id: 'settings', label: 'Settings' },
  { id: 'onboarding', label: 'Onboarding' },
  { id: 'dashboard', label: 'Dashboard (desktop)' },
] as const;

export type ScreenTemplate = (typeof SCREEN_TEMPLATES)[number]['id'];

export interface ScreenContent {
  title?: string;
  subtitle?: string;
  items?: string[];
  button?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The screen's HTML: one artboard of `width`×`height`. Sizes follow a 393 px phone (1440 px for the dashboard). */
export function screenHtml(template: ScreenTemplate, content: ScreenContent, roles: SlideRoles, size: { width: number; height: number }): string {
  const phone = size.width < 600 && size.height / size.width > 1.6;
  const k = template === 'dashboard' ? size.width / 1440 : Math.min(2.2, size.width / 393);
  const px = (n: number) => `${Math.round(n * k)}px`;
  const c = content;
  const t = (s: string | undefined, fallback: string) => esc(s ?? fallback);
  const p = (style: string, value: string, name?: string) => `<p${name ? ` layer-name="${esc(name)}"` : ''} style="margin:0;${style}">${value}</p>`;
  const font = `font-family:${roles.body}`;
  const status = phone
    ? `<div layer-name="Status bar" style="display:flex;justify-content:space-between;align-items:center;height:${px(48)};padding:0 ${px(28)};flex:none">${p(`${font};font-size:${px(16)};font-weight:600;color:${roles.ink}`, '9:41')}<div style="display:flex;gap:${px(5)};align-items:center"><div style="width:${px(17)};height:${px(10)};border-radius:${px(2)};background:${roles.ink}"></div><div style="width:${px(24)};height:${px(11)};border-radius:${px(3)};border:${px(1.5)} solid ${roles.ink}"></div></div></div>`
    : '';
  const homeBar = phone ? `<div layer-name="Home indicator" style="height:${px(34)};display:flex;align-items:center;justify-content:center;flex:none"><div style="width:${px(134)};height:${px(5)};border-radius:${px(3)};background:${roles.ink}"></div></div>` : '';
  const nav = (title: string, back = false) =>
    `<div layer-name="Navigation bar" style="display:flex;align-items:center;gap:${px(8)};padding:${px(8)} ${px(20)};min-height:${px(44)};flex:none">${back ? p(`${font};font-size:${px(17)};color:${roles.accent}`, '‹ Back', 'Back') : ''}${p(`font-family:${roles.display};font-size:${px(back ? 17 : 32)};font-weight:700;color:${roles.ink}${back ? ';margin-left:auto;margin-right:auto;padding-right:' + px(52) : ''}`, esc(title), 'Title')}</div>`;
  const tabBar = (active = 0) =>
    `<div layer-name="Tab bar" style="display:flex;justify-content:space-around;padding:${px(8)} ${px(12)} 0;border-top:${px(1)} solid ${roles.line};background:${roles.bg};flex:none">${['Home', 'Search', 'Saved', 'Profile']
      .map(
        (label, i) =>
          `<div layer-name="Tab ${esc(label)}" style="display:flex;flex-direction:column;align-items:center;gap:${px(4)};width:${px(64)}"><div style="width:${px(24)};height:${px(24)};border-radius:${px(7)};background:${i === active ? roles.accent : roles.line}"></div>${p(`${font};font-size:${px(11)};color:${i === active ? roles.accent : roles.muted}`, label)}</div>`
      )
      .join('')}</div>`;
  const button = (label: string, primary = true) =>
    `<div layer-name="Button" style="display:flex;align-items:center;justify-content:center;height:${px(52)};border-radius:${px(14)};background:${primary ? roles.accent : 'transparent'};flex:none">${p(`${font};font-size:${px(17)};font-weight:600;color:${primary ? roles.bg : roles.accent}`, esc(label))}</div>`;
  const input = (label: string) =>
    `<div layer-name="Field" style="display:flex;flex-direction:column;gap:${px(6)}">${p(`${font};font-size:${px(13)};font-weight:600;color:${roles.muted}`, esc(label))}<div style="height:${px(48)};border-radius:${px(12)};border:${px(1)} solid ${roles.line};background:${roles.bg}"></div></div>`;
  const row = (title: string, sub: string, i: number) =>
    `<div layer-name="Row ${i + 1}" style="display:flex;align-items:center;gap:${px(14)};padding:${px(12)} ${px(20)};border-bottom:${px(1)} solid ${roles.line}"><div style="width:${px(44)};height:${px(44)};border-radius:${px(22)};background:${roles.soft};flex:none"></div><div style="display:flex;flex-direction:column;gap:${px(2)};flex:1 1 0px;min-width:0px">${p(`${font};font-size:${px(17)};font-weight:600;color:${roles.ink}`, esc(title))}${p(`${font};font-size:${px(14)};color:${roles.muted}`, esc(sub))}</div>${p(`${font};font-size:${px(20)};color:${roles.muted}`, '›')}</div>`;
  const screen = (name: string, inner: string, bg = roles.bg) =>
    `<div layer-name="${esc(name)}" style="width:${size.width}px;height:${size.height}px;background:${bg};display:flex;flex-direction:column;overflow:clip">${inner}</div>`;
  const fill = `<div style="flex:1 1 0px;min-height:0px"></div>`;
  const items = c.items ?? ['First item', 'Second item', 'Third item', 'Fourth item', 'Fifth item'];

  switch (template) {
    case 'home': {
      const cards = items
        .slice(0, 2)
        .map(
          (it, i) =>
            `<div layer-name="Card ${i + 1}" style="flex:1 1 0px;min-width:0px;display:flex;flex-direction:column;gap:${px(8)};padding:${px(16)};border-radius:${px(18)};background:${i === 0 ? roles.accent : roles.soft}"><div style="height:${px(64)}"></div>${p(`${font};font-size:${px(16)};font-weight:600;color:${i === 0 ? roles.bg : roles.ink}`, esc(it))}</div>`
        )
        .join('');
      return screen(
        'Home',
        `${status}<div style="display:flex;flex-direction:column;gap:${px(20)};padding:${px(12)} ${px(20)};flex:1 1 0px;min-height:0px">${p(`${font};font-size:${px(15)};color:${roles.muted}`, t(c.subtitle, 'Good morning'), 'Greeting')}${p(`font-family:${roles.display};font-size:${px(32)};font-weight:700;color:${roles.ink}`, t(c.title, 'Today'), 'Title')}<div layer-name="Search" style="height:${px(44)};border-radius:${px(12)};background:${roles.soft};display:flex;align-items:center;padding:0 ${px(14)}">${p(`${font};font-size:${px(15)};color:${roles.muted}`, 'Search')}</div><div style="display:flex;gap:${px(12)}">${cards}</div>${p(`${font};font-size:${px(20)};font-weight:700;color:${roles.ink}`, 'Recent')}<div style="display:flex;flex-direction:column;margin:0 -${px(20)}">${items
          .slice(2, 5)
          .map((it, i) => row(it, 'Updated today', i))
          .join('')}</div></div>${tabBar(0)}${homeBar}`
      );
    }
    case 'list':
      return screen('List', `${status}${nav(c.title ?? 'Library')}<div style="display:flex;flex-direction:column;flex:1 1 0px;min-height:0px">${items.map((it, i) => row(it, c.subtitle ?? 'Short description', i)).join('')}</div>${tabBar(1)}${homeBar}`);
    case 'detail':
      return screen(
        'Detail',
        `${status}${nav('Details', true)}<div layer-name="Image" style="height:${px(240)};background:${roles.soft};flex:none"></div><div style="display:flex;flex-direction:column;gap:${px(12)};padding:${px(20)};flex:1 1 0px;min-height:0px">${p(`font-family:${roles.display};font-size:${px(28)};font-weight:700;color:${roles.ink}`, t(c.title, 'Item title'), 'Title')}${p(`${font};font-size:${px(16)};line-height:1.5;color:${roles.muted}`, t(c.subtitle, 'A few lines that describe this item, what it is for and why someone would open it.'), 'Body')}${fill}${button(c.button ?? 'Continue')}</div>${homeBar}`
      );
    case 'sign-in':
      return screen(
        'Sign in',
        `${status}<div style="display:flex;flex-direction:column;gap:${px(16)};padding:${px(32)} ${px(24)};flex:1 1 0px;min-height:0px"><div layer-name="Logo" style="width:${px(56)};height:${px(56)};border-radius:${px(16)};background:${roles.accent}"></div>${p(`font-family:${roles.display};font-size:${px(30)};font-weight:700;color:${roles.ink};margin-top:${px(16)}`, t(c.title, 'Welcome back'), 'Title')}${p(`${font};font-size:${px(16)};color:${roles.muted}`, t(c.subtitle, 'Sign in to continue'), 'Subtitle')}<div style="display:flex;flex-direction:column;gap:${px(14)};margin-top:${px(16)}">${input('Email')}${input('Password')}</div>${fill}${button(c.button ?? 'Sign in')}${button('Create an account', false)}</div>${homeBar}`
      );
    case 'settings': {
      const toggleRow = (label: string, on: boolean, i: number) =>
        `<div layer-name="Setting ${i + 1}" style="display:flex;align-items:center;padding:${px(14)} ${px(16)};border-bottom:${px(1)} solid ${roles.line};background:${roles.bg}">${p(`${font};font-size:${px(17)};color:${roles.ink};flex:1 1 0px`, esc(label))}<div layer-name="Switch" style="width:${px(51)};height:${px(31)};border-radius:${px(16)};background:${on ? roles.accent : roles.line};display:flex;align-items:center;justify-content:${on ? 'flex-end' : 'flex-start'};padding:${px(2)}"><div style="width:${px(27)};height:${px(27)};border-radius:${px(14)};background:#ffffff"></div></div></div>`;
      const list = c.items ?? ['Notifications', 'Dark mode', 'Sync on cellular', 'Sounds'];
      return screen(
        'Settings',
        `${status}${nav(c.title ?? 'Settings')}<div style="display:flex;flex-direction:column;gap:${px(8)};padding:${px(8)} ${px(16)};flex:1 1 0px;min-height:0px">${p(`${font};font-size:${px(13)};font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:${roles.muted};padding:0 ${px(4)}`, 'General')}<div style="display:flex;flex-direction:column;border-radius:${px(12)};overflow:clip;border:${px(1)} solid ${roles.line}">${list.map((l, i) => toggleRow(l, i % 2 === 0, i)).join('')}</div></div>${tabBar(3)}${homeBar}`,
        roles.soft
      );
    }
    case 'onboarding':
      return screen(
        'Onboarding',
        `${status}<div style="display:flex;flex-direction:column;align-items:center;gap:${px(20)};padding:${px(32)} ${px(28)};flex:1 1 0px;min-height:0px;text-align:center"><div layer-name="Illustration" style="width:100%;height:${px(300)};border-radius:${px(28)};background:${roles.soft}"></div>${p(`font-family:${roles.display};font-size:${px(28)};font-weight:700;color:${roles.ink};margin-top:${px(12)}`, t(c.title, 'Everything in one place'), 'Title')}${p(`${font};font-size:${px(16)};line-height:1.5;color:${roles.muted}`, t(c.subtitle, 'Short sentence on what the app does for you.'), 'Subtitle')}<div layer-name="Dots" style="display:flex;gap:${px(8)}">${[0, 1, 2].map((i) => `<div style="width:${px(i === 0 ? 20 : 8)};height:${px(8)};border-radius:${px(4)};background:${i === 0 ? roles.accent : roles.line}"></div>`).join('')}</div>${fill}<div style="align-self:stretch;display:flex;flex-direction:column">${button(c.button ?? 'Get started')}</div></div>${homeBar}`
      );
    case 'dashboard': {
      const stats = (c.items ?? ['Visitors', 'Signups', 'Revenue', 'Churn'])
        .slice(0, 4)
        .map(
          (it, i) =>
            `<div layer-name="Stat ${i + 1}" style="flex:1 1 0px;min-width:0px;display:flex;flex-direction:column;gap:${px(8)};padding:${px(20)};border-radius:${px(14)};border:${px(1)} solid ${roles.line};background:${roles.bg}">${p(`${font};font-size:${px(14)};color:${roles.muted}`, esc(it))}${p(`font-family:${roles.display};font-size:${px(32)};font-weight:700;color:${roles.ink}`, ['12.4k', '1,208', '$48k', '2.1%'][i]!)}</div>`
        )
        .join('');
      const nav = ['Overview', 'Reports', 'Customers', 'Settings']
        .map((n, i) => `<div style="padding:${px(10)} ${px(14)};border-radius:${px(10)};background:${i === 0 ? roles.soft : 'transparent'}">${p(`${font};font-size:${px(15)};font-weight:${i === 0 ? 600 : 400};color:${i === 0 ? roles.ink : roles.muted}`, n)}</div>`)
        .join('');
      const rows = ['Acme', 'Globex', 'Initech', 'Umbrella']
        .map((n, i) => `<div style="display:flex;padding:${px(14)} ${px(20)};border-top:${px(1)} solid ${roles.line}">${p(`${font};font-size:${px(15)};color:${roles.ink};flex:2 1 0px`, n)}${p(`${font};font-size:${px(15)};color:${roles.muted};flex:1 1 0px`, ['Active', 'Trial', 'Active', 'Paused'][i]!)}${p(`${font};font-size:${px(15)};color:${roles.ink};flex:1 1 0px;text-align:right`, ['$12,400', '$0', '$8,150', '$2,300'][i]!)}</div>`)
        .join('');
      return screen(
        'Dashboard',
        `<div style="display:flex;flex:1 1 0px;min-height:0px"><div layer-name="Sidebar" style="width:${px(240)};flex:none;display:flex;flex-direction:column;gap:${px(4)};padding:${px(24)} ${px(16)};border-right:${px(1)} solid ${roles.line}"><div style="display:flex;align-items:center;gap:${px(10)};margin-bottom:${px(20)}"><div style="width:${px(28)};height:${px(28)};border-radius:${px(8)};background:${roles.accent}"></div>${p(`font-family:${roles.display};font-size:${px(17)};font-weight:700;color:${roles.ink}`, 'Product')}</div>${nav}</div><div style="flex:1 1 0px;min-width:0px;display:flex;flex-direction:column;gap:${px(24)};padding:${px(32)};background:${roles.soft}">${p(`font-family:${roles.display};font-size:${px(28)};font-weight:700;color:${roles.ink}`, t(c.title, 'Overview'), 'Title')}<div style="display:flex;gap:${px(16)}">${stats}</div><div layer-name="Table" style="display:flex;flex-direction:column;border-radius:${px(14)};border:${px(1)} solid ${roles.line};background:${roles.bg};overflow:clip"><div style="display:flex;padding:${px(14)} ${px(20)}">${p(`${font};font-size:${px(13)};font-weight:600;color:${roles.muted};flex:2 1 0px`, 'Customer')}${p(`${font};font-size:${px(13)};font-weight:600;color:${roles.muted};flex:1 1 0px`, 'Status')}${p(`${font};font-size:${px(13)};font-weight:600;color:${roles.muted};flex:1 1 0px;text-align:right`, 'Amount')}</div>${rows}</div></div></div>`
      );
    }
    default:
      throw new OpError(`Unknown screen template "${String(template)}". Templates: ${SCREEN_TEMPLATES.map((s) => s.id).join(', ')}.`);
  }
}

/** Add an app screen from a template after the page's last artboard. Returns its id. */
export function addScreen(tx: Transaction, pageId: string, template: ScreenTemplate, opts: { device?: string; content?: ScreenContent; name?: string } = {}): string {
  const page = tx.getPage(pageId);
  if (!page) throw new OpError('Page not found');
  const preset = DEVICE_PRESETS.find((d) => d.id === (opts.device ?? (template === 'dashboard' ? 'desktop' : 'iphone-16')));
  if (!preset) throw new OpError(`Unknown device "${opts.device}". Devices: ${DEVICE_PRESETS.map((d) => d.id).join(', ')}.`);
  const html = screenHtml(template, opts.content ?? {}, slideRoles(tx.getTokens()), preset);
  const imported = importHtml(html, { sharedCss: '', nodeExists: (id) => !!tx.getNode(id) });
  const spot = nextBoardSpot(tx, page.rootId, preset, 8);
  const ins = insertImported(tx, imported.roots, page.rootId, 'insert-children', { placeTopLevel: () => spot });
  const id = ins.topLevelIds[0];
  if (!id) throw new OpError('The template produced no screen');
  tx.updateNode(id, (n) => {
    if (opts.name?.trim()) {
      n.label = opts.name.trim().slice(0, 200);
      n.labelIsModified = true;
    }
    n.attrs = { ...n.attrs, device: preset.id };
  });
  return id;
}

// ---- prototype links ---------------------------------------------------------

export type LinkTarget = 'next' | 'prev' | 'back' | string;

/** The artboard (top-level frame) a layer is in, or the layer itself when it is one. */
function boardOf(reader: DocReader, id: string): string | null {
  let n = reader.getNode(id);
  while (n?.parentId) {
    const p = reader.getNode(n.parentId);
    if (!p) return null;
    if (p.component === 'PageRoot') return n.id;
    n = p;
  }
  return null;
}

/**
 * Make layers go somewhere when clicked in the show: another artboard on the same page (its id),
 * "next" / "prev" in reading order, or "back" to the screen shown before. null removes the link.
 */
export function setPrototypeLink(tx: Transaction, nodeIds: string[], target: LinkTarget | null): void {
  for (const id of nodeIds) {
    const node = tx.getNode(id);
    if (!node || node.component === 'PageRoot') throw new OpError(`Layer not found: ${id}`);
    if (target && !['next', 'prev', 'back'].includes(target)) {
      const t = tx.getNode(target);
      const parent = t?.parentId ? tx.getNode(t.parentId) : undefined;
      if (!t || parent?.component !== 'PageRoot') throw new OpError(`Link to an artboard (a top-level frame), or "next", "prev" or "back".`);
      const from = boardOf(tx, id);
      const fromRoot = from ? tx.getNode(from)?.parentId : null;
      if (fromRoot !== t.parentId) throw new OpError('Links go to artboards on the same page.');
    }
    tx.updateNode(id, (n) => {
      const attrs = { ...n.attrs };
      if (target) attrs.linkTo = target;
      else delete attrs.linkTo;
      if (Object.keys(attrs).length) n.attrs = attrs;
      else delete n.attrs;
    });
  }
}
