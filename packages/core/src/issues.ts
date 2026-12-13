/** Validation codes from SPECIFICATION.md section 11. E = error, W = warning. */
export type IssueCode =
  | "E001" | "E002" | "E003" | "E004" | "E005" | "E006" | "E007"
  | "E010" | "E011" | "E012"
  | "E020" | "E021" | "E022" | "E023" | "E024"
  | "E030" | "E031" | "E032" | "E033" | "E034" | "E035" | "E036"
  | "E040" | "E050"
  | "W001" | "W002" | "W003" | "W004" | "W005" | "W006" | "W007" | "W008";

export interface Issue {
  code: IssueCode;
  message: string;
  /** JSON pointer into the manifest, or a ZIP entry name, when known. */
  where?: string;
}

export const isError = (i: Issue): boolean => i.code.startsWith("E");

/** Thrown internally to stop processing at a fatal container-level error. */
export class FatalIssue extends Error {
  constructor(public readonly issue: Issue) {
    super(`${issue.code} ${issue.message}`);
  }
}

export function fatal(code: IssueCode, message: string, where?: string): never {
  throw new FatalIssue(where === undefined ? { code, message } : { code, message, where });
}
