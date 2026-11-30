import { useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, External } from "./Icons";

function extractText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (typeof node === "object" && "props" in (node as never)) {
    return extractText((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => extractText(children), [children]);
  const first = Array.isArray(children) ? children[0] : children;
  const className =
    typeof first === "object" && first && "props" in (first as never)
      ? ((first as { props: { className?: string } }).props.className ?? "")
      : "";
  const language = /language-([\w+#-]+)/.exec(className)?.[1] ?? "texto";

  const copy = async () => {
    await window.epaminondas?.copyText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{language}</span>
        <button type="button" className="code-copy" onClick={copy} title="Copiar código">
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

export function Markdown({ content }: { content: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);

  const components = {
    pre: ({ children }: { children?: ReactNode }) => <CodeBlock>{children}</CodeBlock>,
    code: ({ className, children, ...props }: { className?: string; children?: ReactNode }) => {
      const isBlock = /language-/.test(className ?? "") || String(children ?? "").includes("\n");
      if (isBlock) {
        return (
          <code className={className} {...props}>
            {children}
          </code>
        );
      }
      return (
        <code className="inline-code" {...props}>
          {children}
        </code>
      );
    },
    a: ({ href, children }: { href?: string; children?: ReactNode }) => (
      <a
        href={href}
        onClick={(event) => {
          event.preventDefault();
          if (href) void window.epaminondas?.openExternal(href);
        }}
      >
        {children}
        <External size={12} className="link-ext" />
      </a>
    ),
    table: ({ children }: { children?: ReactNode }) => (
      <div className="table-wrap">
        <table>{children}</table>
      </div>
    ),
  };

  return (
    <div className="markdown" ref={wrapRef}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={components as never}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
