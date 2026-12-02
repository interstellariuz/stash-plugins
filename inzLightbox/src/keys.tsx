/**
 * Settings > Plugins: the key settings in one dialog instead of a row each.
 * They stay in inzLightbox.yml, so Stash still lists them one by one should
 * this patch stop applying.
 */

import { PluginApi, React } from "../../shared/stash";
import { KEY_SETTINGS, PLUGIN_ID } from "./settings";

interface PluginSetting {
  name: string;
  display_name?: string | null;
  description?: string | null;
}

type Values = Record<string, string>;

const DEFAULTS = new Map(KEY_SETTINGS.map(([name, , fallback]) => [name, fallback]));
const HELP =
  "KeyboardEvent.code names (Space, ArrowUp, KeyZ), single letters and digits (Z, 5) or a " +
  "comma-separated list; empty means the default, shown greyed out, and none turns the action off. " +
  "Codes are physical keys, so any keyboard layout works.";

function label(s: PluginSetting): string {
  return (s.display_name || s.name).replace(/^Key:\s*/, "");
}

function KeysSetting({ keys }: { keys: PluginSetting[] }) {
  const { plugins, savePluginSettings } = PluginApi.hooks.useSettings();
  const { ModalSetting } = PluginApi.components;
  const { Form } = PluginApi.libraries.Bootstrap;
  const config = plugins[PLUGIN_ID] ?? {};
  const value: Values = {};
  for (const s of keys) value[s.name] = typeof config[s.name] === "string" ? (config[s.name] as string) : "";

  return (
    <ModalSetting
      id={`plugin-${PLUGIN_ID}-keys`}
      heading="Keys"
      subHeading={HELP}
      value={value}
      onChange={(v: Values) => savePluginSettings(PLUGIN_ID, { ...config, ...v })}
      renderValue={(v?: Values) => (
        <span>{keys.map((s) => v?.[s.name]?.trim() || DEFAULTS.get(s.name)).join(" · ")}</span>
      )}
      renderField={(v: Values | undefined, set: (v: Values) => void) => (
        <>
          {keys.map((s) => (
            <Form.Group key={s.name} controlId={`inzlb-${s.name}`}>
              <Form.Label>{label(s)}</Form.Label>
              <Form.Control
                className="text-input"
                placeholder={DEFAULTS.get(s.name)}
                value={v?.[s.name] ?? ""}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ ...v, [s.name]: e.currentTarget.value })}
              />
              {s.description ? <Form.Text className="text-muted">{s.description}</Form.Text> : null}
            </Form.Group>
          ))}
        </>
      )}
    />
  );
}

const isKey = (s: PluginSetting) => DEFAULTS.has(s.name);

export function patchKeySettings(): void {
  // the list Stash renders loses the keys; they travel along for the row below it
  PluginApi.patch.before("PluginSettings", (props: any, ...rest: unknown[]) => {
    if (props?.pluginID !== PLUGIN_ID || !Array.isArray(props.settings)) return [props, ...rest];
    const keys = props.settings.filter(isKey);
    return [{ ...props, settings: props.settings.filter((s: PluginSetting) => !isKey(s)), inzlbKeys: keys }, ...rest];
  });
  PluginApi.patch.after("PluginSettings", (props: any, ...rest: unknown[]) => {
    const result = rest[rest.length - 1];
    if (props?.pluginID !== PLUGIN_ID || !props.inzlbKeys?.length) return result;
    return (
      <>
        {result}
        <div className="plugin-settings">
          <KeysSetting keys={props.inzlbKeys} />
        </div>
      </>
    );
  });
}
