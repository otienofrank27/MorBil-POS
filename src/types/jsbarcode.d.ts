declare module 'jsbarcode' {
  interface JsBarcodeOptions {
    format?: string;
    width?: number;
    height?: number;
    displayValue?: boolean;
    fontSize?: number;
    margin?: number;
    [key: string]: unknown;
  }

  function JsBarcode(
    element: string | Element,
    value: string,
    options?: JsBarcodeOptions
  ): void;

  export default JsBarcode;
}
