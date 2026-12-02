import { redirect } from "next/navigation";

// "Mes élus" is now the officials section of "Ma commune".
export default function MyOfficialsPage() {
  redirect("/ma-commune");
}
