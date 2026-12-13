import { parseChatText, type Inline } from "../lib/chatFormat";

/** A chat reply with its paragraphs, lists and bold names shown properly (see lib/chatFormat.ts). */
export default function ChatText({ text }: { text: string }) {
  const runs = (parts: Inline[]) =>
    parts.map((p, i) => (p.bold ? <strong key={i} className="font-semibold">{p.text}</strong> : <span key={i}>{p.text}</span>));

  return (
    <div className="flex flex-col gap-[10px]" dir="auto">
      {parseChatText(text).map((block, i) => {
        if (block.kind === "paragraph") {
          return (
            <p key={i} dir="auto">
              {block.lines.map((line, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  {runs(line)}
                </span>
              ))}
            </p>
          );
        }
        const ListTag = block.kind === "numbers" ? "ol" : "ul";
        return (
          <ListTag
            key={i}
            dir="auto"
            className={`flex flex-col gap-[6px] ps-[20px] ${block.kind === "numbers" ? "list-decimal" : "list-disc"} marker:text-secondary-purple`}
          >
            {block.items.map((item, j) => (
              <li key={j}>{runs(item)}</li>
            ))}
          </ListTag>
        );
      })}
    </div>
  );
}
