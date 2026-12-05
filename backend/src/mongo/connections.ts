import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

const uri = process.env.MONGO_AZURE_URI;
if (!uri) throw new Error("MONGO_AZURE_URI puuttuu");

// Kannan nimi on osoitteessa isäntänimen jälkeen: mongodb+srv://user:pass@host/AOI?...
// Ilman sitä MongoDB käyttää oletuskantaa "test" ja kirjoitukset menevät väärään paikkaan.
const dbNameInUri = uri.split("?")[0].split("/").slice(3).join("/");
if (!dbNameInUri) {
  throw new Error(
    "MONGO_AZURE_URI:sta puuttuu kannan nimi (esim. .../AOI?...). " +
    "Ilman sitä MongoDB käyttäisi oletuskantaa 'test'."
  );
}

// Local/Azure — peltolohkot, kasvulohkot, ML_data
export const parcelConnection = mongoose.createConnection(uri, {
  maxPoolSize: 5,
  serverSelectionTimeoutMS: 8000,
});

parcelConnection.on("connected", () =>
  console.log(`Parcel DB: connected (${parcelConnection.name})`)
);
parcelConnection.on("error", (err: Error) => console.error("Parcel DB error:", err));

export const ensureParcelConnected = () => parcelConnection.asPromise();