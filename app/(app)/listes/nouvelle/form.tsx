"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { useToast } from "@/app/components/ui/toast";
import { createPack, searchPeople } from "@/lib/follow-pack-actions";
import { haptic } from "@/lib/haptics";
import { errorText } from "@/lib/i18n-social";
import { useSafeTransition } from "@/lib/safe-transition";

type Person = { id: string; handle: string; display_name: string; avatar_url: string | null };

export function NewPackForm({ lang }: { lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const router = useRouter();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Person[]>([]);
  const [picked, setPicked] = useState<Person[]>([]);
  const [pending, start] = useSafeTransition();

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return setFound([]);
    let live = true;
    const t = setTimeout(async () => {
      const r = await searchPeople(query);
      if (live) setFound(r);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const add = (p: Person) => {
    haptic("selection");
    setPicked((l) => (l.some((x) => x.id === p.id) || l.length >= 150 ? l : [...l, p]));
    setQ("");
    setFound([]);
  };
  const ready = title.trim().length >= 3 && picked.length >= 2;

  return (
    <form
      className="px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        start(async () => {
          const r = await createPack({ title, description, members: picked.map((p) => p.id) });
          if (!r.ok) {
            haptic("error");
            toast({ text: errorText(r.error, lang, fr ? "Liste impossible à créer." : "Could not make the pack."), error: true });
            return;
          }
          haptic("success");
          router.push(`/listes/${r.data}`);
        });
      }}
    >
      <label className="block">
        <span className="text-[14px] font-semibold">{fr ? "Nom de la liste" : "Pack name"}</span>
        <input className="input mt-1.5" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder={fr ? "Ex. Les journalistes politiques" : "E.g. Political journalists"} required />
      </label>
      <label className="mt-4 block">
        <span className="text-[14px] font-semibold">{fr ? "Description (facultatif)" : "Description (optional)"}</span>
        <textarea className="textarea mt-1.5" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
      </label>

      <label className="mt-5 block">
        <span className="text-[14px] font-semibold">{fr ? "Ajouter des comptes" : "Add accounts"} <span className="font-normal text-muted">· {picked.length}/150</span></span>
        <input className="search-field mt-1.5 w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder={fr ? "Nom ou @pseudo" : "Name or @handle"} autoCapitalize="none" autoCorrect="off" />
      </label>
      {found.length > 0 && (
        <ul className="mt-2 overflow-hidden rounded-2xl border border-line bg-card">
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => add(p)} className="tap-row flex w-full items-center gap-3 px-3 py-2.5 text-left">
                <Avatar src={p.avatar_url} name={p.display_name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{p.display_name}</span>
                  <span className="block truncate text-[13px] text-muted">@{p.handle}</span>
                </span>
                <span className="text-[14px] font-semibold text-green-deep">{picked.some((x) => x.id === p.id) ? "✓" : fr ? "Ajouter" : "Add"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {picked.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {picked.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setPicked((l) => l.filter((x) => x.id !== p.id))} className="pill pill-on flex items-center gap-1.5" aria-label={fr ? `Retirer ${p.display_name}` : `Remove ${p.display_name}`}>
                {p.display_name} <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <button type="submit" className="btn-primary mt-6 w-full" disabled={!ready || pending}>
        {pending ? "…" : fr ? "Créer la liste" : "Make the pack"}
      </button>
      {!ready && <p className="mt-2 text-center text-[13px] text-muted">{fr ? "Un nom et au moins deux comptes." : "A name and at least two accounts."}</p>}
    </form>
  );
}
