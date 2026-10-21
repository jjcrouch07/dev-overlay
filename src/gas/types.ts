export interface GasProject {
  name: string;
  dir: string;
  scriptId: string;
  rootDir: string;
  gitPrefix: string;
  /** The old root-level script of a repo that has moved to one project per app. Shown only on request. */
  legacy?: boolean;
}
export interface GasDeployment {
  id: string;
  ver: string;
  description: string;
}
export type FileHashes = Record<string, string>;
/** A live file's git blob hash as served, and with CRLF line endings turned into LF. */
export interface LiveFile {
  raw: string;
  lf: string;
}
/** Live files by name. A plain string stands for a file whose two hashes are the same. */
export type LiveFiles = Record<string, LiveFile | string>;
export interface GasDeploymentResult {
  ver: string;
  label: string;
  matchHash: string | null;
  /** With a match: live files that commit does not share (empty when exact). Without: files that differ from newest main. */
  differing: string[];
  /** Live files identical in the closest commit, and the live file count. */
  /** Commits since the matched one (up to main's newest) that changed files under this project's folder. */
  relevantBehind?: number;
  same?: number;
  total?: number;
  error?: string;
  /** This version could not be rechecked just now; the result shown is from the last good check. */
  staleError?: string;
}
export interface GasProjectResult {
  name: string;
  legacy?: boolean;
  error?: string;
  /** The project could not be rechecked just now; the results shown are from the last good check. */
  staleError?: string;
  deployments: GasDeploymentResult[];
  totalVersions: number;
}
export interface GasLive {
  projects: GasProjectResult[];
}
export type GasCache = Record<string, Record<string, Record<string, LiveFile>>>;
export interface GasView {
  checking: boolean;
  live?: GasLive;
  error?: string;
}
export type Exec = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; maxBuffer?: number }
) => Promise<{ stdout: string; stderr: string }>;
export interface ClaspApi {
  listDeployments(p: GasProject): Promise<GasDeployment[]>;
  pullVersion(p: GasProject, ver: string): Promise<{ dir: string; cleanup: () => Promise<void> }>;
  /** Makes `dir` if needed and creates a standalone Apps Script project in it (writes .clasp.json and appsscript.json). */
  createProject(dir: string, title: string): Promise<void>;
}
