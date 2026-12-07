import { Asset } from 'expo-asset';
import { VideoEngine } from './engine';

export const BUILTIN_LUTS = [
  { name: 'Teal & Orange', asset: require('../../assets/luts/teal-and-orange.cube') },
  { name: 'Warm Film', asset: require('../../assets/luts/warm-film.cube') },
  { name: 'Kenya Gold', asset: require('../../assets/luts/kenya-gold.cube') },
  { name: 'Faded Matte', asset: require('../../assets/luts/faded-matte.cube') },
  { name: 'Bleach Bypass', asset: require('../../assets/luts/bleach-bypass.cube') },
  { name: 'Noir', asset: require('../../assets/luts/noir.cube') },
  { name: 'Coastal', asset: require('../../assets/luts/coastal.cube') },
  { name: 'Punch', asset: require('../../assets/luts/punch.cube') },
];

const builtinNames = new Set(BUILTIN_LUTS.map((look) => look.name.toLowerCase()));

export function isBuiltin(lut) {
  return builtinNames.has(String(lut?.name || '').toLowerCase());
}

export async function ensureBuiltinLUTs() {
  let existing = [];
  try {
    existing = await VideoEngine.listLUTs();
  } catch (error) {
    existing = [];
  }

  const byName = new Map(existing.map((lut) => [String(lut.name).toLowerCase(), lut]));

  for (const definition of BUILTIN_LUTS) {
    const key = definition.name.toLowerCase();
    if (byName.has(key)) continue;
    try {
      const asset = Asset.fromModule(definition.asset);
      await asset.downloadAsync();
      const result = await VideoEngine.importLUT(asset.localUri || asset.uri, definition.name);
      byName.set(key, result);
    } catch (error) {
      console.warn(`Could not install LUT ${definition.name}:`, error?.message || error);
    }
  }

  return VideoEngine.listLUTs();
}
