// routes/devRoutes.ts
import { Router, Request, Response } from "express";
import fs from "fs";
import path from "path";

const JSONStream = require("JSONStream");
import { FieldParcel } from "../mongo/models/FieldParcel";
import { CropParcel } from "../mongo/models/CropParcel";
import { CropType } from "../mongo/models/CropType";

let cropImportRunning = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));


async function insertBatchWithRetry(model: any, docs: any[], label: string, maxAttempts = 3): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await model.insertMany(docs, { ordered: false });
      return true;
    } catch (e: any) {
      const writeErrors = e.writeErrors ?? [];
      const codeOf = (w: any) => w.err?.code ?? w.code;
      const permanent = writeErrors.length > 0 &&
        writeErrors.every((w: any) => codeOf(w) === 11000 || codeOf(w) === 16755);

      if (permanent) {
        const bad = writeErrors
          .filter((w: any) => codeOf(w) === 16755)
          .map((w: any) => docs[w.err?.index ?? w.index])
          .filter(Boolean);
        if (bad.length > 0) {
          fs.appendFileSync("invalid_geometries.jsonl", bad.map((d: any) => JSON.stringify(d)).join("\n") + "\n");
          console.log(`${label}: ${bad.length} virheellistä geometriaa tallennettu invalid_geometries.jsonl`);
        }
        return true;
      }
      console.error(`${label}: yritys ${attempt}/${maxAttempts}: ${e.name} ${e.code ?? ""} ${String(e.message).slice(0, 150)}`);
      await sleep(5000 * attempt);
    }
  }
  return false;
}

const router = Router();

// ─────────────────────────────────────────
// PELTOLOHKOT
// ──────────────────────────────────────
// 

router.post("/import-FieldParcels", async (req: Request, res: Response) => {
  const startTime = performance.now();
  const filePath = process.env.PELTOLOHKO_FILE_PATH || "D:\\Peltolohkot_kasvulohkot\\peltolohkot.json";
  const BATCH = 500;
  let batch: any[] = [];
  let inserted = 0;

  const pipeline = fs.createReadStream(filePath).pipe(JSONStream.parse("*"));

  await new Promise<void>((resolve, reject) => {
    pipeline.on("data", async (doc: any) => {
      batch.push({
        tunnus: doc.tunnus,
        peruslohkotunnus: doc.peruslohkotunnus,
        vuosi: doc.vuosi,
        pinta_ala: doc.pinta_ala ? parseFloat(doc.pinta_ala) : null,
        luomuviljely: doc.luomuviljely,
        geometry: doc.geometry,
      });

      if (batch.length >= BATCH) {
        pipeline.pause();
        const toInsert = batch.splice(0, BATCH);
        try {
          await FieldParcel.insertMany(toInsert, { ordered: false });
          inserted += toInsert.length;
          console.log(`Peltolohkot inserted: ${inserted}`);
        } catch (e) {
          console.error(e);
        }
        pipeline.resume();
      }
    });

    pipeline.on("end", async () => {
      if (batch.length > 0) {
        await FieldParcel.insertMany(batch, { ordered: false });
        inserted += batch.length;
      }
      console.log(`Peltolohkot total: ${inserted}`);
      resolve();
    });
    pipeline.on("error", reject);
  });

  console.log("ElapsedTime (sec): ", (performance.now() - startTime) / 1000);
  res.json({ inserted });
});

// ─────────────────────────────────────────
// KASVULOHKOT
// ─────────────────────────────────────────

async function loadExistingKeys(vuosi: string): Promise<Set<string>> {
  const keys = new Set<string>();
  const PAGE = 10000;
  let from = "";

  while (true) {
    let page: any[] | null = null;

    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        page = await CropParcel.find(
          { peruslohkotunnus: { $gte: from } },
          { _id: 0, peruslohkotunnus: 1, lohkonumero: 1, vuosi: 1 }
        )
          .sort({ peruslohkotunnus: 1, lohkonumero: 1, vuosi: 1 })
          .hint({ peruslohkotunnus: 1, lohkonumero: 1, vuosi: 1 })
          .limit(PAGE)
          .lean()
          .maxTimeMS(300000);
        break;
      } catch (e: any) {
        console.error(`Avainten haku: yritys ${attempt}/5: ${e.name} ${String(e.message).slice(0, 100)}`);
        await sleep(5000 * attempt);
      }
    }
    if (page === null) throw new Error("Avainten haku epäonnistui");
    if (page.length === 0) break;

    const full = page.length === PAGE;
    const last = page[page.length - 1].peruslohkotunnus;

    for (const d of page) {
      if (full && d.peruslohkotunnus === last) continue; // haetaan uudelleen seuraavalla sivulla
      if (d.vuosi === vuosi) keys.add(`${d.peruslohkotunnus}|${d.lohkonumero}`);
    }
    if (!full) break;
    from = last;
    if (keys.size % 100000 < PAGE) console.log(`Avaimia haettu: ${keys.size}`);
  }
  return keys;
}

router.post("/import-CropParcels", async (req: Request, res: Response) => {
  const startTime = performance.now();
  const vuosiParam = req.query.vuosi ? String(req.query.vuosi) : null;
  const dir = process.env.KASVULOHKO_DIR || "D:\\Peltolohkot_kasvulohkot";
  const filePath = path.join(dir, `kasvulohkot_${vuosiParam ?? "2025"}.json`);

  if (cropImportRunning) {
    console.log("⛔ Tuonti on jo käynnissä, uusi pyyntö hylätty");
    return res.status(409).json({ error: "Tuonti on jo käynnissä" });
  }
  cropImportRunning = true;
  console.log(`▶ Tuonti käynnistyi: vuosi=${vuosiParam ?? "-"}, tiedosto=${filePath}`);

  try {
    const BATCH = 500;
    const skipExisting = req.query.skipExisting === "true" && vuosiParam !== null;

    let existing = new Set<string>();
    if (skipExisting) {
      console.log(`Haetaan jo kannassa olevat avaimet (vuosi ${vuosiParam})...`);
      existing = await loadExistingKeys(vuosiParam!);
      console.log(`Kannassa jo: ${existing.size}`);
    }

    let batch: any[] = [];
    let inserted = 0;
    let skipped = 0;
    let failed = 0;

    const pipeline = fs.createReadStream(filePath).pipe(JSONStream.parse("*"));

    await new Promise<void>((resolve, reject) => {
      pipeline.on("data", async (doc: any) => {
        const docVuosi = String(Number(doc.vuosi)); // 2023.0 → "2023"

        // Suoja: tiedoston sisältö ei vastaa pyydettyä vuotta → keskeytä heti
        if (vuosiParam !== null && docVuosi !== vuosiParam) {
          pipeline.destroy();
          reject(new Error(
            `VUOSI_MISMATCH: tiedostossa vuosi ${docVuosi}, pyydetty ${vuosiParam} (${filePath})`
          ));
          return;
        }

        if (skipExisting && existing.has(`${doc.peruslohkotunnus}|${doc.lohkonumero}`)) {
          skipped++;
          return;
        }

        batch.push({
          tunnus: doc.tunnus,
          peruslohkotunnus: doc.peruslohkotunnus,
          lohkonumero: doc.lohkonumero,
          vuosi: docVuosi,
          pinta_ala: doc.pinta_ala ? parseFloat(doc.pinta_ala) : null,
          kasvikoodi: doc.kasvikoodi,
          luomuviljely: doc.luomuviljely,
          geometry: doc.geometry,
        });

        if (batch.length >= BATCH) {
          pipeline.pause();
          const toInsert = batch.splice(0, BATCH);
          const ok = await insertBatchWithRetry(CropParcel, toInsert, "Kasvulohkot");
          if (ok) inserted += toInsert.length;
          else failed += toInsert.length;
          console.log(`Kasvulohkot inserted: ${inserted} | ohitettu: ${skipped} | epäonnistui: ${failed}`);
          pipeline.resume();
        }
      });

      pipeline.on("end", async () => {
        if (batch.length > 0) {
          const ok = await insertBatchWithRetry(CropParcel, batch, "Kasvulohkot (loppu)");
          if (ok) inserted += batch.length;
          else failed += batch.length;
        }
        console.log(`Kasvulohkot total: ${inserted} | ohitettu: ${skipped} | epäonnistui: ${failed}`);
        resolve();
      });
      pipeline.on("error", reject);
    });

    console.log("ElapsedTime (sec): ", (performance.now() - startTime) / 1000);
    res.json({ inserted, skipped, failed });
  } catch (e: any) {
    console.error(`❌ ${e.message}`);
    res.status(400).json({ error: e.message });
  } finally {
    cropImportRunning = false;
  }
});


router.post("/import-CropTypes", async (req: Request, res: Response) => {
  const dir = process.env.KASVULOHKO_DIR || "D:\\Peltolohkot_kasvulohkot";
  const filePath = path.join(dir, "kasvilajit_kaikki.json");
  const docs = JSON.parse(fs.readFileSync(filePath, "utf-8"));

  // Lisää puuttuvat koodit ja päivittää kaikkien värit
  const ops = docs.map((doc: any) => {
    const kasvikoodi = String(doc.kasvikoodi);
    return {
      updateOne: {
        filter: { kasvikoodi },
        update: { $set: { kasvikoodi, color: generateCropColor(kasvikoodi) } },
        upsert: true,
      },
    };
  });

  const result = await CropType.bulkWrite(ops, { ordered: false });
  res.json({
    total: docs.length,
    inserted: result.upsertedCount,
    updated: result.modifiedCount,
    file: filePath,
  });
});

// ─────────────────────────────────────────
// KASVIKOODIEN VÄRIT
// Käsin valitut värit yleisimmille kasveille, muut ryhmävärillä
// ─────────────────────────────────────────

const CROP_COLORS: Record<string, string> = {
  // Viljat: kullan ja beigen sävyt
  "1110": "#B8860B", // Syysvehnä
  "1120": "#DAA520", // Kevätvehnä
  "1220": "#B07D3E", // Kevätruis
  "1230": "#9C6B30", // Syysruis
  "1310": "#E3B04B", // Rehuohra
  "1320": "#F0C674", // Mallasohra
  "1330": "#C99A3B", // Syysohra
  "1400": "#EBD18A", // Kaura
  "1410": "#D9BD6A", // Syyskaura
  "1545": "#CDA85A", // Seoskasvusto (viljat)
  "1601": "#C5B358", "1602": "#C5B358", "1603": "#C5B358",
  "1604": "#C5B358", "1605": "#C5B358", // Vihantaviljat

  // Valkuaiskasvit: oliivinvihreät
  "2110": "#8DB33A", // Ruokaherne
  "2120": "#7A9E2F", // Rehuherne
  "2200": "#6B8E23", // Härkäpapu
  "2300": "#267300", // Soijapapu (CDL)
  "2430": "#9ACD32", // Apila

  // Peruna ja juurikkaat: ruskeat, sokerijuurikas violetti
  "3110": "#8B5A2B", // Ruokaperuna
  "3120": "#9B6A3B", // Ruokateollisuusperuna
  "3130": "#7A4A1E", // Tärkkelysperuna
  "3210": "#9B4F96", // Sokerijuurikas
  "3230": "#9B4F96", // Sokerijuurikas, energia (vanha koodisto)

  // Öljy- ja kuitukasvit: keltaiset, pellava sininen
  "4110": "#FFE600", // Kevätrypsi
  "4120": "#F2D500", // Syysrypsi
  "4210": "#FFD700", // Kevätrapsi
  "4220": "#E6C200", // Syysrapsi
  "4300": "#FFFF00", // Auringonkukka (CDL)
  "4610": "#7FA7D9", // Öljypellava
  "4620": "#6A93C9", // Kuitupellava
  "4525": "#3F6B35", // Kuituhamppu
  "4530": "#4F7942", // Öljyhamppu

  // Nurmet: vihreät (vanhat koodit samalla värillä kuin vastaava uusi)
  "6130": "#4CAF50", "6121": "#4CAF50", "6111": "#4CAF50", "6210": "#4CAF50", // Rehunurmi
  "6140": "#2E7D32", "6122": "#2E7D32", "6112": "#2E7D32", "6220": "#2E7D32", // Laidunnurmi
  "6150": "#81C784", "6123": "#81C784", "6113": "#81C784",                   // Siemennurmi
  "6151": "#81C784", "6125": "#81C784", "6115": "#81C784",
  "6050": "#66BB6A", "6051": "#66BB6A", // Viherlannoitusnurmi
  "6300": "#6B8E5A", // Luonnonlaidun ja -niitty

  // Kesannot ja ympäristöalat: harmaat ja harmaanvihreät
  "9409": "#8FA98F", "9405": "#8FA98F", // Luonnonhoitonurmi / -pelto
  "9412": "#A3B18A", // Viherkesanto (nurmi ja niitty)
  "9403": "#C2B280", // Sänkikesanto
  "9404": "#A0896B", // Avokesanto
  "9710": "#9E9E9E", "9700": "#9E9E9E", "9620": "#B0B0B0", // Viljelemätön
  "9809": "#7FA38F", "9811": "#7FA38F", // Suojavyöhyke
  "9820": "#8AA899", // Suojakaista
};

function generateCropColor(kasvikoodi: string): string {
  if (CROP_COLORS[kasvikoodi]) return CROP_COLORS[kasvikoodi];

  // Ryhmän perussävy ensimmäisen numeron mukaan
  const groupHue: Record<string, number> = {
    "1": 40,   // viljat
    "2": 75,   // valkuaiskasvit
    "3": 25,   // peruna, juurikkaat
    "4": 55,   // öljy-, kuitu-, energiakasvit
    "5": 290,  // puutarhakasvit
    "6": 120,  // nurmet, rehu
    "9": 205,  // kesannot, ympäristöalat
  };
  const base = groupHue[kasvikoodi.charAt(0)] ?? 0;

  // Pieni vaihtelu ryhmän sisällä (±15°, vaaleus 40–65 %)
  let hash = 0;
  for (const char of kasvikoodi) {
    hash = char.charCodeAt(0) + ((hash << 5) - hash);
  }
  const h = Math.abs(hash);
  const hue = (base + (h % 31) - 15 + 360) % 360;
  const light = 40 + (Math.floor(h / 31) % 26);
  const sat = kasvikoodi.charAt(0) === "9" ? 25 : 60; // kesannot himmeämpinä
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

export default router;