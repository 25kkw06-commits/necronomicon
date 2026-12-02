import type { DataItem } from "../core/ast.ts";

function describeType(item: DataItem): string {
  const pic = item.pic;
  if (!pic) return "group";
  if (pic.kind !== "numeric") return `${pic.kind === "alphabetic" ? "letters" : "text"}, ${pic.length} chars`;
  const intDigits = pic.length - pic.scale;
  const parts = [`${intDigits} digit${intDigits === 1 ? "" : "s"}`];
  if (pic.scale) parts.push(`${pic.scale} decimal${pic.scale === 1 ? "" : "s"}`);
  parts.push(pic.signed ? "signed" : "unsigned");
  return `number, ${parts.join(", ")}`;
}

function flatten(items: DataItem[], depth = 0): { item: DataItem; depth: number }[] {
  return items.flatMap((item) => [{ item, depth }, ...flatten(item.children, depth + 1)]);
}

export function DataTable({ items }: { items: DataItem[] }) {
  if (items.length === 0) {
    return <p className="empty">No WORKING-STORAGE items. Declare data under DATA DIVISION to see it here.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="data">
        <caption className="sr-only">Data dictionary from WORKING-STORAGE</caption>
        <thead>
          <tr>
            <th scope="col">Level</th>
            <th scope="col">Name</th>
            <th scope="col">PIC</th>
            <th scope="col">Holds</th>
            <th scope="col">Starts as</th>
            <th scope="col">Repeats</th>
          </tr>
        </thead>
        <tbody>
          {flatten(items).map(({ item, depth }) => (
            <tr key={`${item.name}-${item.line}`} className={item.pic ? "" : "group"}>
              <td className="num">{String(item.level).padStart(2, "0")}</td>
              <th scope="row" style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>{item.name}</th>
              <td className="mono">{item.pic?.raw ?? ""}</td>
              <td>{describeType(item)}</td>
              <td className="mono">{item.value === undefined ? "" : JSON.stringify(item.value)}</td>
              <td className="num">{item.occurs ? `${item.occurs}×` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
