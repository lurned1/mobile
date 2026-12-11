/** The artifact has no file system: built-in scenarios are bundled, saves go to the artifact store. */
const none = () => {
  throw new Error("No file system in the browser.");
};
const fs = { existsSync: () => false, readdirSync: () => [] as string[], readFileSync: none, writeFileSync: none, mkdirSync: () => undefined };
export default fs;
export const { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } = fs;
