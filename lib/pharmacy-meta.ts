/**
 * Search and link-preview text for the on-duty pharmacies page, one per town.
 *
 * People look for "pharmacie de garde Bouaké", not for the national list. Like the big local
 * directories (one indexable address per town, each with its own title), every town that has a
 * list this week gets its own title, description and canonical address
 * (/ma-commune/pharmacies?commune=<id>). A town with no list this week shows its nearest towns'
 * lists: that page is not a page of its own for search engines (noindex, canonical to the national
 * page), or Google would show "Pharmacies de garde à Daoukro" above another town's numbers.
 */
import { clipDescription } from "@/lib/meta-text";

export const PHARMACIES_PATH = "/ma-commune/pharmacies";

/** The ?commune= value as a known commune id; null for "all" (empty), undefined when absent or unknown. */
export function communeParam(value: string | undefined, known: (id: number) => boolean): number | null | undefined {
  if (value === "") return null;
  if (!value || !/^\d{1,4}$/.test(value)) return undefined;
  const id = Number(value);
  return known(id) ? id : undefined;
}

export type PharmacyMeta = {
  title: string;
  description: string;
  canonical: string;
  index: boolean;
};

/**
 * `town` is the asked town (id + name) or null for the national page; `count` is how many of its
 * pharmacies are listed now (0 = it falls back to the nearest towns). `over`: that list is last
 * week's, off duty since Saturday 8 AM. The page keeps its address but does not claim a count.
 */
export function pharmacyMeta(town: { id: number; name: string } | null, count: number, fr: boolean, over = false): PharmacyMeta {
  if (!town || count === 0) {
    return {
      title: fr ? "Pharmacies de garde" : "On-duty pharmacies",
      description: fr
        ? "Pharmacies de garde de la semaine en Côte d'Ivoire : Abidjan (Cocody, Yopougon, Abobo…) et l'intérieur, avec leurs numéros. Liste relue chaque jour."
        : "This week's on-duty pharmacies in Côte d'Ivoire: Abidjan (Cocody, Yopougon, Abobo…) and the interior, with phone numbers. List read every day.",
      canonical: PHARMACIES_PATH,
      index: !town,
    };
  }
  const n = fr
    ? count === 1 ? "1 pharmacie de garde" : `${count} pharmacies de garde`
    : count === 1 ? "1 on-duty pharmacy" : `${count} on-duty pharmacies`;
  return {
    title: fr ? `Pharmacies de garde à ${town.name}` : `On-duty pharmacies in ${town.name}`,
    description: clipDescription(
      over
        ? fr
          ? `Pharmacies de garde à ${town.name}, avec le quartier et le numéro à appeler. Garde du samedi 8 h au samedi suivant, nouvelle liste attendue.`
          : `On-duty pharmacies in ${town.name}, with the area and the number to call. Duty runs Saturday 8 AM to the next Saturday, new list expected.`
        : fr
        ? `${n} à ${town.name} cette semaine, avec le quartier et le numéro à appeler. Garde du samedi 8 h au samedi suivant, liste relue chaque jour.`
        : `${n} in ${town.name} this week, with the area and the number to call. Duty runs Saturday 8 AM to the next Saturday, list read every day.`,
    ),
    canonical: `${PHARMACIES_PATH}?commune=${town.id}`,
    index: true,
  };
}
