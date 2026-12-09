import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api.js";
import { useAuth } from "../lib/AuthContext.jsx";
import { COLORS, TYPE, SPACE, RADIUS } from "../constants/theme.js";
import Card from "../components/ui/Card.jsx";
import { PrimaryButton, SecondaryButton, DangerButton } from "../components/ui/Button.jsx";

const ROLES = ["salesperson", "cce", "admin"];

export default function TeamPage() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(null); // the user object being edited, or null
  const [resetting, setResetting] = useState(null); // the user object having its password reset

  const refresh = useCallback(() => {
    api.listUsers().then(setUsers).catch((e) => setError(e.message));
  }, []);

  useEffect(refresh, [refresh]);

  if (user?.role !== "admin") {
    return (
      <div style={{ maxWidth: "560px", margin: "0 auto" }}>
        <h1 style={{ ...TYPE.title, marginBottom: SPACE.md }}>Team</h1>
        <div style={{ ...TYPE.body, color: COLORS.inkSoft }}>Only an admin can manage the team.</div>
      </div>
    );
  }

  async function toggleActive(u) {
    await api.updateUser(u.id, { active: !u.active });
    refresh();
  }

  return (
    <div style={{ maxWidth: "720px", margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: SPACE.md }}>
        <h1 style={{ ...TYPE.title }}>Team</h1>
        <PrimaryButton onClick={() => setShowAdd(true)} style={{ padding: "8px 16px", fontSize: "13px", minHeight: "auto" }}>
          + Add agent
        </PrimaryButton>
      </div>

      {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.sm }}>{error}</div>}

      <Card style={{ overflow: "hidden" }}>
        {users.length === 0 ? (
          <div style={{ ...TYPE.body, color: COLORS.inkSoft, textAlign: "center", padding: SPACE.xl }}>No agents yet.</div>
        ) : (
          users.map((u, i) => (
            <div
              key={u.id}
              data-testid={`agent-row-${u.id}`}
              style={{
                // Wraps on a phone: who they are on top, the buttons on their
                // own row underneath, so nothing overlaps or gets cut off.
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: `${SPACE.sm} ${SPACE.md}`,
                padding: SPACE.md,
                borderBottom: i < users.length - 1 ? `1px solid ${COLORS.border}` : "none",
                opacity: u.active ? 1 : 0.55,
              }}
            >
              <div style={{ flex: "1 1 200px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
                <div style={{ ...TYPE.body, fontWeight: 600, lineHeight: 1.3 }}>
                  {u.name} {!u.active && <span style={{ ...TYPE.label, fontSize: "10px", color: COLORS.correction, marginLeft: SPACE.xs }}>Deactivated</span>}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 10px", lineHeight: 1.3 }}>
                  <span style={{ ...TYPE.label, fontSize: "11px", color: COLORS.ledgerGreen, textTransform: "capitalize" }}>{u.role === "cce" ? "Customer care" : u.role}</span>
                  <span style={{ ...TYPE.body, fontSize: "12.5px", color: COLORS.inkSoft, fontVariantNumeric: "tabular-nums" }}>{u.phone}</span>
                  {u.role === "cce" && <span style={{ ...TYPE.body, fontSize: "11.5px", color: u.available ? COLORS.ledgerGreen : COLORS.inkSoft }}>{u.available ? "● Available" : "○ Away"}</span>}
                </div>
              </div>

              <div style={{ flex: "1 1 260px", display: "flex", flexWrap: "wrap", gap: SPACE.xs, justifyContent: "flex-end" }}>
                <SecondaryButton onClick={() => setEditing(u)} style={{ padding: "0 14px", fontSize: "13px", minHeight: "44px" }}>
                  Edit
                </SecondaryButton>
                <SecondaryButton onClick={() => setResetting(u)} style={{ padding: "0 14px", fontSize: "13px", minHeight: "44px" }}>
                  Reset password
                </SecondaryButton>
                {u.id === user.id ? (
                  <span style={{ ...TYPE.body, fontSize: "12px", color: COLORS.inkSoft, alignSelf: "center", minWidth: "84px", textAlign: "center" }}>You</span>
                ) : u.active ? (
                  <DangerButton onClick={() => toggleActive(u)} style={{ padding: "0 14px", fontSize: "13px", minHeight: "44px", minWidth: "96px" }}>
                    Deactivate
                  </DangerButton>
                ) : (
                  <PrimaryButton onClick={() => toggleActive(u)} style={{ padding: "0 14px", fontSize: "13px", minHeight: "44px", minWidth: "96px" }}>
                    Reactivate
                  </PrimaryButton>
                )}
              </div>
            </div>
          ))
        )}
      </Card>

      <ProductListCard />

      {showAdd && <AddAgentModal onClose={() => setShowAdd(false)} onSaved={() => { setShowAdd(false); refresh(); }} />}
      {editing && (
        <EditAgentModal
          agent={editing}
          isSelf={editing.id === user.id}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh(); }}
        />
      )}
      {resetting && <ResetPasswordModal agent={resetting} onClose={() => setResetting(null)} onSaved={() => setResetting(null)} />}
    </div>
  );
}

// Every org sees its own product list on the capture form's chips
// (ProductChips.jsx) - this is where an admin edits it. Lives on the
// Team page rather than a separate Settings page since it's the only
// other org-level admin setting v1 has.
function ProductListCard() {
  const { organization, updateOrganization } = useAuth();
  const [products, setProducts] = useState(organization?.product_list || []);
  const [newProduct, setNewProduct] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setProducts(organization?.product_list || []);
  }, [organization?.product_list]);

  function addProduct() {
    const trimmed = newProduct.trim();
    if (!trimmed || products.includes(trimmed)) { setNewProduct(""); return; }
    setProducts([...products, trimmed]);
    setNewProduct("");
    setSaved(false);
  }

  function removeProduct(p) {
    setProducts(products.filter((x) => x !== p));
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const updated = await api.updateOrgProductList(products);
      updateOrganization({ product_list: updated.product_list });
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card style={{ padding: SPACE.lg, marginTop: SPACE.md }}>
      <h2 style={{ ...TYPE.title, fontSize: "16px", marginBottom: SPACE.xs }}>Products</h2>
      <div style={{ ...TYPE.body, fontSize: "12.5px", color: COLORS.inkSoft, marginBottom: SPACE.md }}>
        What shows up as product chips on the capture form for this org.
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: SPACE.xs, marginBottom: SPACE.md }}>
        {products.map((p) => (
          <span
            key={p}
            style={{
              ...TYPE.body,
              fontSize: "13px",
              padding: "6px 8px 6px 12px",
              borderRadius: "999px",
              border: `1.5px solid ${COLORS.border}`,
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {p}
            <button
              onClick={() => removeProduct(p)}
              aria-label={`Remove ${p}`}
              style={{ border: "none", background: "none", cursor: "pointer", color: COLORS.inkSoft, fontSize: "14px", lineHeight: 1, padding: 0 }}
            >
              ×
            </button>
          </span>
        ))}
        {products.length === 0 && <div style={{ ...TYPE.body, color: COLORS.inkSoft, fontSize: "12.5px" }}>No products yet - add at least one below.</div>}
      </div>

      <div style={{ display: "flex", gap: SPACE.xs, marginBottom: SPACE.md }}>
        <input
          value={newProduct}
          onChange={(e) => setNewProduct(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addProduct())}
          placeholder="Add a product..."
          style={{ ...TYPE.body, flex: 1, padding: "8px 10px", borderRadius: "6px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg }}
        />
        <SecondaryButton onClick={addProduct} style={{ padding: "8px 14px", fontSize: "13px", minHeight: "auto" }}>Add product</SecondaryButton>
      </div>

      {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.sm }}>{error}</div>}

      <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
        <PrimaryButton onClick={save} disabled={saving} style={{ padding: "8px 16px", fontSize: "13px", minHeight: "auto" }}>
          {saving ? "Saving…" : "Save products"}
        </PrimaryButton>
        {saved && <span style={{ ...TYPE.body, fontSize: "12.5px", color: COLORS.ledgerGreen }}>Saved.</span>}
      </div>
    </Card>
  );
}

function ModalShell({ title, children, onClose }) {
  return (
    <div
      style={{
        position: "fixed", inset: 0, background: "rgba(42, 36, 28, 0.45)",
        display: "flex", alignItems: "center", justifyContent: "center", padding: SPACE.lg, zIndex: 50,
      }}
      onClick={onClose}
    >
      <Card style={{ padding: SPACE.lg, width: "100%", maxWidth: "380px" }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ ...TYPE.title, fontSize: "17px", marginBottom: SPACE.md }}>{title}</h2>
        {children}
      </Card>
    </div>
  );
}

const inputStyle = {
  ...TYPE.body,
  width: "100%",
  padding: "10px 12px",
  borderRadius: RADIUS,
  border: `1.5px solid ${COLORS.border}`,
  marginBottom: SPACE.md,
  boxSizing: "border-box",
};

const labelStyle = { ...TYPE.label, fontSize: "11px", marginBottom: "4px", display: "block" };

function AddAgentModal({ onClose, onSaved }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("salesperson");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.createUser({ name, phone, password, role });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Add agent" onClose={onClose}>
      <form onSubmit={submit}>
        <label style={labelStyle}>Name</label>
        <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} required />

        <label style={labelStyle}>Phone (with country code)</label>
        <input style={inputStyle} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91XXXXXXXXXX" required />

        <label style={labelStyle}>Temporary password</label>
        <input style={inputStyle} type="text" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />

        <label style={labelStyle}>Role</label>
        <select style={inputStyle} value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>

        {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.md }}>{error}</div>}

        <div style={{ display: "flex", gap: SPACE.sm, justifyContent: "flex-end" }}>
          <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={saving}>{saving ? "Adding…" : "Add agent"}</PrimaryButton>
        </div>
      </form>
    </ModalShell>
  );
}

function EditAgentModal({ agent, isSelf, onClose, onSaved }) {
  const [name, setName] = useState(agent.name);
  const [role, setRole] = useState(agent.role);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      // Self-editing skips the role field entirely (see below), so there's
      // nothing to change there - only send what the form actually showed.
      await api.updateUser(agent.id, isSelf ? { name } : { name, role });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title={`Edit ${agent.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label style={labelStyle}>Name</label>
        <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} required />

        {isSelf ? (
          <div style={{ ...TYPE.body, fontSize: "12.5px", color: COLORS.inkSoft, marginBottom: SPACE.md }}>
            You can't change your own role here - ask another admin.
          </div>
        ) : (
          <>
            <label style={labelStyle}>Role</label>
            <select style={inputStyle} value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </>
        )}

        {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.md }}>{error}</div>}

        <div style={{ display: "flex", gap: SPACE.sm, justifyContent: "flex-end" }}>
          <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton>
        </div>
      </form>
    </ModalShell>
  );
}

function ResetPasswordModal({ agent, onClose, onSaved }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.resetUserPassword(agent.id, password);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <ModalShell title={`Password reset`} onClose={onSaved}>
        <div style={{ ...TYPE.body, marginBottom: SPACE.md }}>
          {agent.name}'s password has been changed. Share the new password with them directly - it won't be shown again here.
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <PrimaryButton onClick={onSaved}>Done</PrimaryButton>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title={`Reset password for ${agent.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label style={labelStyle}>New password</label>
        <input style={inputStyle} type="text" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />

        {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.md }}>{error}</div>}

        <div style={{ display: "flex", gap: SPACE.sm, justifyContent: "flex-end" }}>
          <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={saving}>{saving ? "Resetting…" : "Reset"}</PrimaryButton>
        </div>
      </form>
    </ModalShell>
  );
}
