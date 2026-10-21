export interface ProjectText {
  name: string;
  description: string;
}

export function gitignoreFile(): string {
  return [".DS_Store", "node_modules/", ".env", "dist/", "build/", "*.log", ".claude/worktrees/", ""].join("\n");
}

export function readmeFile({ name, description }: ProjectText): string {
  return `# ${name}\n\n${description}\n`;
}

export function claudeMdFile({ name, description }: ProjectText): string {
  return [
    `# ${name}`,
    "",
    description,
    "",
    "## Commands",
    "",
    "- Build: not set up yet.",
    "- Test: not set up yet.",
    "",
    "## Go live",
    "",
    'Not defined yet. Ask the owner what "go live" means for this project (what gets pushed or deployed, and where), then write the answer here.',
    "",
  ].join("\n");
}
