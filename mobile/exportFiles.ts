// The two files a plan can be exported as, with the same words as the website.
import { today } from "./days";

export const SPREADSHEET = {
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  UTI: "org.openxmlformats.spreadsheetml.sheet",
};
export const FULL_COPY = { mimeType: "application/json", UTI: "public.json" };
export type FileKind = typeof SPREADSHEET | typeof FULL_COPY;

/** The phone's own date and nothing the person typed. */
export const spreadsheetName = () => `cash-flow-plan-${today()}.xlsx`;
/** The same name as on the website. */
export const fullCopyName = (accountId: number) => `cashflow-account-${accountId}.json`;

export const EXPORTS = [
  {
    key: "spreadsheet",
    title: "Export a spreadsheet",
    note: "An Excel file of your income, bills and next 90 days. Opens in Excel, Google Sheets or Numbers.",
  },
  {
    key: "fullCopy",
    title: "Export a full copy (JSON)",
    note: "Every detail, for moving your plan or keeping a backup.",
  },
] as const;
export type ExportKey = (typeof EXPORTS)[number]["key"];

export const MAKING_FILE = "Making the file…";
export const COULD_NOT_MAKE_FILE = "Could not make the file. Check your connection and try again.";
/** The file arrived, but the share menu did not open. */
export const COULD_NOT_SHARE = "Could not open the share menu. Try again.";
