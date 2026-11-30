import brand from "../assets/brand.png";

interface Props {
  /** Classes extras, como `hero-mark` (62px) ou `lane-idle-mark`. */
  className?: string;
  pulse?: boolean;
  alt?: string;
}

/**
 * Marca do Epaminondas. A arte é a mesma do ícone do app, então a janela,
 * a barra de tarefas e a interface mostram o mesmo símbolo.
 */
export function BrandMark({ className = "", pulse = false, alt = "" }: Props) {
  return (
    <div className={["brand-mark", pulse ? "pulse" : "", className].filter(Boolean).join(" ")}>
      <img src={brand} alt={alt} draggable={false} />
    </div>
  );
}
