import { toJson } from './json.mjs';
import { toXml } from './xml.mjs';

export const exporters = { json: toJson, xml: toXml };
