/**
 * The field table: every setting of a Post-tab row, per route and app. The open row, the Blotato request, the
 * by-hand list and the agent's read all come from here. Adding an app or a setting means adding lines below.
 * Blotato names checked against https://backend.blotato.com/openapi.json on 2026-12-31.
 * Defaults equal what NamiCut sent before the table, so a saved post goes out as it did.
 */
import { APP_NAMES, type PageApp } from "./page";
import type { PackApp } from "./publish-pack";

export type Route = "blotato" | "webhook" | "custom" | "manual";
/** "ab": nothing saved. It shows the pack's other titles and covers, for a test you start yourself in the app. */
export type Control = "pick-title" | "pick-cover" | "text" | "line" | "seg" | "select" | "switch" | "moment" | "ab";
export type Value = string | boolean;
export type Field = {
  /** Where it is saved on the row: text, titleId, coverId, privacy, aiLabel, extra.<name>, or set.<key> for any other key. */
  key: string;
  label: string;
  control: Control;
  /** wire: the value Blotato wants for this choice, when it differs from the saved one. */
  options?: { value: string; label: string; wire?: string }[];
  default?: Value;
  part: "post" | "setting";
  more?: true;
  when?: { key: string; is: string };
  /** Blotato: the post.target field it fills (text: post.content.text). */
  wire?: string;
  /** Blotato wants it every time; other fields are left out while they are at their default. */
  need?: true;
  /** A switch Blotato reads the other way round ("Comments" on = disabledComments false). */
  not?: true;
  /** Blotato wants a list (comma-separated in the row). */
  list?: true;
};
export type AppFields = { sent: Field[]; hand: Field[] };

const yesNo = (key: string, label: string, def: boolean, more?: true, extra: Partial<Field> = {}): Field =>
  ({ key, label, control: "switch", default: def, part: "setting", ...(more ? { more } : {}), ...extra });
const ai = (wire: string, need?: true): Field => yesNo("aiLabel", "Made with AI", false, true, { wire, ...(need ? { need } : {}) });
const comment = (wire?: string, when?: Field["when"]): Field => ({ key: "extra.comment", label: "First comment", control: "text", part: "post", ...(wire ? { wire } : {}), ...(when ? { when } : {}) });
const text = (label: string, when?: Field["when"]): Field => ({ key: "text", label, control: "text", part: "post", wire: "text", need: true, ...(when ? { when } : {}) });
const reel = { key: "postAs", is: "reel" };
const postAs: Field = { key: "postAs", label: "Post as", control: "seg", part: "post", default: "reel", wire: "mediaType", need: true,
  options: [{ value: "reel", label: "Reel" }, { value: "story", label: "Story" }] };

/** Blotato, video posts: what it sends for you, and what you add yourself after it is live. */
const BLOTATO: Record<PageApp, AppFields> = {
  youtube: {
    sent: [
      { key: "titleId", label: "Title", control: "pick-title", part: "post", wire: "title", need: true },
      text("Description"),
      { key: "coverId", label: "Thumbnail", control: "pick-cover", part: "post", wire: "thumbnailUrl" },
      { key: "privacy", label: "Privacy", control: "seg", part: "setting", default: "Public", wire: "privacyStatus", need: true,
        options: [{ value: "Public", label: "Public", wire: "public" }, { value: "Unlisted", label: "Unlisted", wire: "unlisted" }, { value: "Private", label: "Private", wire: "private" }] },
      yesNo("notify", "Notify subscribers", true, undefined, { wire: "shouldNotifySubscribers", need: true, when: { key: "privacy", is: "Public" } }),
      yesNo("madeForKids", "Made for kids", false, true, { wire: "isMadeForKids", need: true }),
      ai("containsSyntheticMedia", true),
    ],
    hand: [
      { key: "extra.tags", label: "Tags", control: "line", part: "setting" },
      comment(),
      { key: "abTest", label: "A/B test", control: "ab", part: "post" },
    ],
  },
  tiktok: {
    sent: [
      text("Caption"),
      { key: "privacy", label: "Privacy", control: "seg", part: "setting", default: "Public", wire: "privacyLevel", need: true,
        options: [{ value: "Public", label: "Everyone", wire: "PUBLIC_TO_EVERYONE" }, { value: "Followers", label: "Followers", wire: "FOLLOWER_OF_CREATOR" },
          { value: "Friends", label: "Friends", wire: "MUTUAL_FOLLOW_FRIENDS" }, { value: "Only me", label: "Only me", wire: "SELF_ONLY" }] },
      { key: "coverAt", label: "Cover moment", control: "moment", part: "setting", default: "", wire: "videoCoverTimestamp" },
      yesNo("comments", "Comments", true, undefined, { wire: "disabledComments", need: true, not: true }),
      yesNo("duet", "Duet", true, undefined, { wire: "disabledDuet", need: true, not: true }),
      yesNo("stitch", "Stitch", true, undefined, { wire: "disabledStitch", need: true, not: true }),
      yesNo("draft", "Send as draft", false, true, { wire: "isDraft" }),
      yesNo("paid", "Paid partnership", false, true, { wire: "isBrandedContent", need: true }),
      yesNo("ownBrand", "Your own brand", false, true, { wire: "isYourBrand", need: true }),
      ai("isAiGenerated", true),
    ],
    hand: [comment()],
  },
  instagram: {
    sent: [
      postAs,
      text("Caption", reel),
      { key: "coverId", label: "Cover", control: "pick-cover", part: "post", wire: "coverImageUrl", when: reel },
      yesNo("feed", "Also on your grid", true, undefined, { wire: "shareToFeed", need: true, when: reel }),
      comment("firstComment", reel),
      { key: "collaborators", label: "Collaborators", control: "line", part: "setting", more: true, default: "", wire: "collaborators", list: true },
      { key: "trial", label: "Trial reel", control: "select", part: "setting", more: true, default: "", wire: "trial", when: reel,
        options: [{ value: "", label: "Off" }, { value: "MANUAL", label: "Share by hand" }, { value: "SS_PERFORMANCE", label: "Share if it does well" }] },
      ai("isAiGenerated"),
    ],
    hand: [],
  },
  facebook: {
    sent: [postAs, text("Caption"), comment("firstComment", reel), ai("isAiGenerated")],
    hand: [],
  },
  linkedin: { sent: [text("Text")], hand: [comment()] },
  x: { sent: [text("Text")], hand: [comment()] },
  threads: {
    sent: [
      text("Text"),
      { key: "replyControl", label: "Who can reply", control: "seg", part: "setting", default: "everyone", wire: "replyControl",
        options: [{ value: "everyone", label: "Everyone" }, { value: "accounts_you_follow", label: "People you follow" }, { value: "mentioned_only", label: "Mentioned only" }] },
    ],
    hand: [comment()],
  },
  pinterest: {
    sent: [
      { key: "titleId", label: "Title", control: "pick-title", part: "post", wire: "title" },
      text("Description"),
      { key: "extra.link", label: "Link", control: "line", part: "setting", wire: "link" },
      { key: "altText", label: "Alt text", control: "line", part: "setting", more: true, default: "", wire: "altText" },
    ],
    hand: [],
  },
  bluesky: { sent: [text("Text")], hand: [] },
  telegram: {
    sent: [
      text("Text"),
      yesNo("silent", "Silent", false, true, { wire: "disableNotification" }),
      yesNo("protect", "Protect content", false, true, { wire: "protectContent" }),
    ],
    hand: [],
  },
  discord: { sent: [text("Text")], hand: [] },
  googlebusiness: { sent: [text("Text")], hand: [] },
};

/** Apps where Blotato needs a place picked at connect: what it is called. */
export const PLACE: Partial<Record<PageApp, string>> = { facebook: "Page", pinterest: "Board", discord: "Channel", googlebusiness: "Location" };

/** Every field of a row on this route. Webhook and Your own API get the whole payload; by hand, you do everything. */
export function fieldsFor(route: Route, app: PageApp): AppFields {
  const t = BLOTATO[app];
  if (route === "blotato") return t;
  const all = [...t.sent, ...t.hand];
  return route === "manual" ? { sent: [], hand: all } : { sent: all, hand: [] };
}
/** Every field an app has on any route, once. */
export const allFields = (app: PageApp): Field[] => fieldsFor("manual", app).hand;
export const fieldOf = (app: PageApp, key: string) => allFields(app).find((f) => f.key === key);
/** Does this route send it for you? */
export const sends = (route: Route, app: PageApp, key: string) => fieldsFor(route, app).sent.some((f) => f.key === key);

const OWN = ["text", "titleId", "coverId", "privacy", "aiLabel"] as const;
/** The saved value, or undefined. */
export function rawValue(row: Partial<PackApp>, key: string): Value | undefined {
  if ((OWN as readonly string[]).includes(key)) return (row as any)[key];
  if (key.startsWith("extra.")) return (row.extra as any)?.[key.slice(6)];
  return row.set?.[key];
}
/** The value a row has: what is saved, else the table's default. */
export function valueOf(row: Partial<PackApp>, f: Field): Value | undefined {
  const v = rawValue(row, f.key);
  return v === undefined ? f.default : v;
}
/** A copy of the row with one field set. Saved names stay where they always were; anything new goes in `set`. */
export function setValue<T extends Partial<PackApp>>(row: T, key: string, v: Value | undefined): T {
  const out: any = { ...row };
  if ((OWN as readonly string[]).includes(key)) {
    if (v === undefined) delete out[key]; else out[key] = v;
  } else if (key.startsWith("extra.")) {
    const extra = { ...(out.extra ?? {}) };
    if (v === undefined) delete extra[key.slice(6)]; else extra[key.slice(6)] = v;
    out.extra = extra;
  } else {
    const set = { ...(out.set ?? {}) };
    if (v === undefined) delete set[key]; else set[key] = v;
    if (Object.keys(set).length) out.set = set; else delete out.set;
  }
  return out;
}
/** Is the field shown, given the row's other values? */
export function shown(row: Partial<PackApp>, app: PageApp, f: Field): boolean {
  if (!f.when) return true;
  const other = fieldOf(app, f.when.key);
  return String(other ? valueOf(row, other) ?? "" : rawValue(row, f.when.key) ?? "") === f.when.is;
}
/** The fields of a row as the screen and agents see them: shown ones only, sent or by hand. */
export function rowFields(route: Route, row: Partial<PackApp> & { app: PageApp }) {
  const t = fieldsFor(route, row.app);
  const pick = (list: Field[]) => list.filter((f) => shown(row, row.app, f));
  return { sent: pick(t.sent), hand: pick(t.hand) };
}

/** A value of the right kind for a field: true/false for a switch, one of the choices, a time in milliseconds. */
function checkValue(f: Field, v: unknown): Value {
  if (f.control === "ab") throw new Error(`${f.label} has nothing to set: it shows the other titles and covers for a test you start in the app`);
  if (f.control === "switch") {
    if (typeof v !== "boolean") throw new Error(`${f.label} must be true or false`);
    return v;
  }
  if (typeof v !== "string") throw new Error(`${f.label} must be text`);
  if (f.options && !f.options.some((o) => o.value === v)) throw new Error(`${f.label} must be one of ${f.options.map((o) => o.value || "(off)").join(", ")}`);
  if (f.control === "moment" && v !== "" && !/^\d{1,9}$/.test(v)) throw new Error(`${f.label} must be a time in milliseconds`);
  return v;
}
/** A saved `set` value the table allows for this app; throws otherwise. Keys of other apps are refused. */
export function checkSet(app: PageApp, key: string, v: unknown): Value {
  const f = fieldOf(app, key);
  if (!f || (OWN as readonly string[]).includes(key) || key.startsWith("extra.")) throw new Error(`${app} has no setting "${key}"`);
  const out = checkValue(f, v);
  if (typeof out === "string" && out.length > 1000) throw new Error(`${f.label} is too long (max 1000 characters)`);
  return out;
}
/**
 * One field set by its key (any key of the table, as agents set them). null puts it back to its default.
 * ids: the pack's titles and covers, for the A/B/C picks. Length limits are checked when the row is saved.
 */
export function checkField(app: PageApp, key: string, v: unknown, ids: { titles: string[]; covers: string[] }): Value | null {
  const f = fieldOf(app, key);
  if (!f) throw new Error(`${APP_NAMES[app]} has no field "${key}". Its fields: ${allFields(app).filter((x) => x.control !== "ab").map((x) => x.key).join(", ")}`);
  if (v === null && f.control !== "ab") return null;
  if (f.control === "pick-title" || f.control === "pick-cover") {
    const [what, list] = f.control === "pick-title" ? ["title", ids.titles] : ["cover", ids.covers];
    if (typeof v !== "string" || !list.includes(v)) throw new Error(`${f.label} must be one of the pack's ${what} ids: ${list.join(", ") || `no ${what}s yet`}`);
    return v;
  }
  return checkValue(f, v);
}

/** One field as an agent reads it. by: "sent" (the route sends it) or "hand" (the user adds it in the app). */
export type FieldView = { key: string; label: string; control: Control; choices?: { value: string; label: string }[]; value: Value | null; default?: Value;
  by: "sent" | "hand"; more?: true; hidden?: string };
/**
 * Every field of a row on its route, with its value (the default when nothing is saved). A field another field hides
 * is still listed, with `hidden` saying when it shows. A/B test is left out when the pack has one title and one cover.
 */
export function fieldsView(route: Route, row: Partial<PackApp> & { app: PageApp }, pack: { titles: number; covers: number }): FieldView[] {
  const t = fieldsFor(route, row.app);
  const one = (f: Field, by: FieldView["by"]): FieldView => ({
    key: f.key, label: f.label, control: f.control,
    ...(f.options ? { choices: f.options.map(({ value, label }) => ({ value, label })) } : {}),
    value: f.control === "ab" ? null : valueOf(row, f) ?? null,
    ...(f.default !== undefined ? { default: f.default } : {}), by,
    ...(f.more ? { more: true as const } : {}),
    ...(f.when && !shown(row, row.app, f) ? { hidden: `only when ${f.when.key} is ${f.when.is}` } : {}),
  });
  const ab = (f: Field) => f.control !== "ab" || pack.titles > 1 || pack.covers > 1;
  return [...t.sent.filter(ab).map((f) => one(f, "sent")), ...t.hand.filter(ab).map((f) => one(f, "hand"))];
}

/**
 * The Blotato post.target fields of one row, from the table. `values` are the row's own values (key → value);
 * `picked` fills the pick fields: the title's text and the uploaded cover's address. Hidden fields are left out
 * (a needed switch sends false).
 */
/** Does this row send a cover: the app has a cover field and the row's other values show it (an Instagram Story hides it)? */
export function blotatoSendsCover(app: PageApp, values: Record<string, Value | undefined>): boolean {
  const f = BLOTATO[app].sent.find((x) => x.control === "pick-cover" && x.wire);
  return !!f && shown({ app, ...rowFromValues(values) }, app, f);
}
export function blotatoTarget(app: PageApp, values: Record<string, Value | undefined>, picked: { title?: string; cover?: string } = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const row = { app, ...rowFromValues(values) };
  for (const f of BLOTATO[app].sent) {
    if (!f.wire || f.wire === "text") continue;
    const visible = shown(row, app, f);
    let v = visible ? valueOf(row, f) : f.control === "switch" && f.need ? false : undefined;
    if (f.control === "pick-cover" || f.control === "pick-title") {
      const got = f.control === "pick-cover" ? picked.cover : picked.title;
      if (visible && got) out[f.wire] = got;
      else if (f.need) out[f.wire] = "";
      continue;
    }
    if (v === undefined || v === "") { if (f.need && f.control !== "switch") out[f.wire] = ""; continue; }
    if (!f.need && v === f.default) continue;
    if (f.not) v = !v;
    const opt = f.options?.find((o) => o.value === v);
    if (opt?.wire) v = opt.wire;
    if (f.list) out[f.wire] = String(v).split(",").map((x) => x.trim().replace(/^@/, "")).filter(Boolean).slice(0, 3);
    else if (f.wire === "trial") out.trial = { graduationStrategy: v };
    else if (f.control === "moment") out[f.wire] = Number(v);
    else out[f.wire] = v;
  }
  return out;
}
/** A row-shaped object from key → value (the payload carries values by key). */
function rowFromValues(values: Record<string, Value | undefined>): Partial<PackApp> {
  let row: Partial<PackApp> = {};
  for (const [k, v] of Object.entries(values)) if (v !== undefined) row = setValue(row, k, v);
  return row;
}
/** Does Blotato read the row's text (a Story has none)? */
export const blotatoSendsText = (app: PageApp, values: Record<string, Value | undefined>) => {
  const f = BLOTATO[app].sent.find((x) => x.key === "text");
  return !!f && shown({ app, ...rowFromValues(values) }, app, f);
};
