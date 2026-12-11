/** Just enough of node:path for code paths that run in the browser build. */
const join = (...p: string[]) => p.filter(Boolean).join("/").replace(/\/+/g, "/");
const dirname = (p: string) => p.replace(/\/[^/]*$/, "") || ".";
const relative = (_from: string, to: string) => to;
const resolve = (...p: string[]) => join(...p);
const path = { join, dirname, relative, resolve, sep: "/" };
export default path;
export { join, dirname, relative, resolve };
