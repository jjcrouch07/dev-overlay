/** What to call the place a repo is pushed to: GitHub when it is, otherwise just `origin`. */
export function remoteLabel(host: string | null): string {
  return host === "github.com" ? "GitHub" : "origin";
}

/** Swaps the word GitHub in a sentence for the remote's label. */
export function remoteWords(text: string, label: string): string {
  return label === "GitHub" ? text : text.replace(/GitHub/g, label);
}
