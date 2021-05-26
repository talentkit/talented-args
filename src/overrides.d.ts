declare module 'table-layout' {
  class TableLayout {
    constructor(data: Record<any, any>[], options: Record<any, any>);
    load(data);
    getWrapped(): string[];
    getLines(): string[];
    renderLines(): string[];
    toString(): string;
  }
  export default TableLayout;
}
