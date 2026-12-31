import { Plus, SquarePen } from "lucide-react";
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS as limits } from "@filestor/shared/contracts";
import { ErrorBox, Heading, Meta } from "./support-display";
import { FilePicker, Files } from "./support-files";
import type { SupportModel } from "./use-support";
import styles from "./support.module.css";

export function SupportForm({ model: m }: { model: SupportModel }) {
  const edit = m.screen === "edit" ? m.ticket : undefined;
  return <>
    <Heading icon={edit ? SquarePen : Plus} title={edit ? "Edit Ticket" : "New Support Ticket"}
      subtitle={edit ? `Editing ${edit.number}` : "Describe your issue and we'll get back to you"} />
    <section className={styles.section}>
      <form onSubmit={event => {
        event.preventDefault();
        void m.submit(new FormData(event.currentTarget));
      }}>
        <fieldset disabled={!!m.pending} className="min-w-0 space-y-5">
          {!edit && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label><span className={styles.label}>Name</span>
                <input className={styles.field} name="name" autoComplete="name" placeholder="Your name"
                  readOnly={!!m.user} defaultValue={m.user?.name} maxLength={120} required />
              </label>
              <label><span className={styles.label}>Email</span>
                <input className={styles.field} name="email" type="email" autoComplete="email" placeholder="you@example.com"
                  readOnly={!!m.user} defaultValue={m.user?.email} maxLength={254} required />
              </label>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label><span className={styles.label}>Category</span>
              <select name="category" className={styles.field} defaultValue={edit?.category ?? "general"}>
                {Object.entries(SUPPORT_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label><span className={styles.label}>Subject</span>
              <input className={styles.field} name="subject" defaultValue={edit?.subject} required maxLength={limits.subject} placeholder="Brief description" />
            </label>
          </div>
          <label className="block"><span className={styles.label}>Description</span>
            <textarea className={styles.field + " block resize-y"} name="message" required maxLength={limits.message}
              defaultValue={edit?.message} rows={6} placeholder="Describe your issue in detail..." />
          </label>
          {edit && edit.files.length > 0 && <Meta label="Existing Attachments"><Files files={edit.files} model={m} /></Meta>}
          <div>
            <span className={styles.label}>
              {edit ? "Add Attachments" : "Attachments"}
              <span className="ml-1 font-normal normal-case">(max 10 MB each, up to 5 files)</span>
            </span>
            <FilePicker draft={m.form} />
          </div>
          {m.error && <ErrorBox message={m.error} />}
          <div className="flex flex-wrap justify-end gap-3 pt-1">
            <button type="button" className={styles.secondary} onClick={m.cancel}>Cancel</button>
            <button type="submit" className={styles.primary}>
              {m.pending === "submit" ? (edit ? "Saving..." : "Submitting...") : (edit ? "Save Changes" : "Submit Ticket")}
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  </>;
}
