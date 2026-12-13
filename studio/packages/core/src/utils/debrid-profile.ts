import type { Service, UserData } from '../db/schemas.js';

export const personalServices = ['realdebrid', 'torbox'] as const;
export type PersonalService = (typeof personalServices)[number];
export const isPersonalService = (id: unknown): id is PersonalService =>
  id === 'realdebrid' || id === 'torbox';

const builtins = new Set(['library', 'anime-tosho-new']);
const names =
  /^(?:TorBox|Real-Debrid|RD \+ TB|Studio) VN · (4K|Full HD|Tiết kiệm 720p)$/;
const description =
  /^Ưu tiên 4K, phụ đề Việt và nguồn có sẵn trên (?:TorBox|Real-Debrid|RD \+ TB|Studio)\. Phim lẻ, phim bộ và anime\.$/;

// An empty Service Wrap list means ALL services. Retain the selection while
// both are off, so disabling a pair cannot opt another service into the list.
function relink(ids: Service['id'][], active: PersonalService[]) {
  if (!active.length || !ids.some(isPersonalService)) return ids;
  const next = ids.flatMap((id) => (isPersonalService(id) ? active : [id]));
  return [...new Set(next)];
}

// Only rewrite the known starter labels, never arbitrary variant scripts,
// custom manifest URLs, or private provider filters belonging to other addons.
export function selectDebrid(
  data: UserData,
  selected: readonly PersonalService[]
): UserData {
  const active = personalServices.filter((id) => selected.includes(id));
  const label =
    active.length === 2
      ? 'RD + TB'
      : active[0] === 'torbox'
        ? 'TorBox'
        : active.length
          ? 'Real-Debrid'
          : 'Studio';
  const services = (data.services || []).map((s) =>
    isPersonalService(s.id) ? { ...s, enabled: active.includes(s.id) } : s
  );
  for (const id of active)
    if (!services.some((s) => s.id === id))
      services.push({ id, enabled: true, credentials: {} });
  const result: UserData = { ...data, services };
  if (data.serviceWrap?.services)
    result.serviceWrap = {
      ...data.serviceWrap,
      services: relink(data.serviceWrap.services, active),
    };
  if (data.presets)
    result.presets = data.presets.map((p) => {
      if (
        !builtins.has(p.type) ||
        !Array.isArray(p.options?.services) ||
        !p.options.services.some(isPersonalService)
      )
        return p;
      const options: typeof p.options = {
        ...p.options,
        services: relink(p.options.services, active),
      };
      if (
        p.type === 'library' &&
        /^(?:TorBox|Real-Debrid|RD \+ TB|Studio) Library$/.test(p.options.name)
      )
        options.name = label + ' Library';
      return { ...p, options };
    });
  if (data.addonName && names.test(data.addonName)) {
    result.addonName = data.addonName.replace(names, label + ' VN · $1');
    if (data.addonDescription && description.test(data.addonDescription))
      result.addonDescription =
        'Ưu tiên 4K, phụ đề Việt và nguồn có sẵn trên ' +
        label +
        '. Phim lẻ, phim bộ và anime.';
    if (data.variants)
      result.variants = data.variants.map((v) => ({
        ...v,
        script: v.script.replace(
          /^(set addon(?:Name|Description) = ")(?:TorBox|Real-Debrid|RD \+ TB|Studio)(?= (?:VN · |· ))/gm,
          '$1' + label
        ),
      }));
  }
  return result;
}

// Keep the saved secret for re-enabling, but never give a disabled service's
// credentials to stream processing or a preset reading credentials directly.
export function playbackDebrid(data: UserData): UserData {
  const disabled = new Set(
    data.services
      ?.filter((s) => isPersonalService(s.id) && s.enabled === false)
      .map((s) => s.id)
  );
  if (!disabled.size) return data;
  const services = data.services?.filter((s) => !disabled.has(s.id));
  const hasActive = services?.some((s) => s.enabled);
  const presets = data.presets?.flatMap((p) => {
    if (!hasActive && builtins.has(p.type)) return [];
    if (
      disabled.has('torbox') &&
      (p.type === 'torbox' || p.type === 'torbox-search')
    )
      return [];
    const selected = p.options?.services;
    if (!Array.isArray(selected) || !selected.some((id) => disabled.has(id)))
      return [p];
    const remaining = selected.filter((id) => !disabled.has(id));
    if (!remaining.length) return [];
    return [{ ...p, options: { ...p.options, services: remaining } }];
  });
  return { ...data, services, presets };
}
