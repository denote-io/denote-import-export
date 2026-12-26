import { parsePluginManifest, type DenotePlugin } from "@denote/plugin-sdk";
import manifestJson from "../plugin.json";
import { declaredExecutables } from "./pandoc";
import { activateImportExport } from "./plugin";

const manifest = parsePluginManifest(manifestJson);

const plugin: DenotePlugin = {
  manifest,
  activate: (context) => activateImportExport(context, declaredExecutables(manifest)),
};

export default plugin;
