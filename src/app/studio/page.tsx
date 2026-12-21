import { connection } from "next/server";
import "./base.css";
import "./studio.css";
import Studio from "./studio";

export default async function StudioPage() {
  await connection(); // the key is read when the page is asked for, not when it is built
  return <Studio speechModel={!!process.env.GEMINI_API_KEY} />;
}
