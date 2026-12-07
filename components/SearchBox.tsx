export function SearchBox({
  defaultValue = "",
  action = "/search",
  large = false,
}: {
  defaultValue?: string;
  action?: string;
  large?: boolean;
}) {
  const id = large ? "q-hero" : "q";
  return (
    <form className={large ? "search search-large" : "search"} action={action} method="get" role="search">
      <label htmlFor={id} className="visually-hidden">
        Search products
      </label>
      <input
        id={id}
        name="q"
        type="search"
        placeholder="Search products, brands or barcodes"
        defaultValue={defaultValue}
        autoComplete="off"
        enterKeyHint="search"
      />
      <button type="submit">Search</button>
    </form>
  );
}
