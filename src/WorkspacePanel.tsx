export function WorkspacePanel() {
  const pathname = window.location.pathname;
  const label = pathname === "/records" ? "Records placeholder" : "Ticket placeholder";

  return (
    <div className="control-page">
      <p>{label}</p>
    </div>
  );
}
