/** The words on the phone's screen, in the page's language, from the server. */
export interface ScreenWords {
  readonly listening: string;
  readonly youSay: string;
  readonly command: string;
  /** "Check before you approve". */
  readonly title: string;
  /** "You send exactly". */
  readonly sends: string;
  readonly to: string;
  readonly fee: string;
  readonly reading: string;
  /** Whose money pays. */
  readonly from: string;
  readonly approve: string;
  readonly sent: string;
}
