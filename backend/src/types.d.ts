// pdf-parse's package root runs debug code when imported as ESM; the inner module is safe.
declare module "pdf-parse/lib/pdf-parse.js" {
  const parse: (data: Buffer) => Promise<{ text: string }>;
  export default parse;
}
