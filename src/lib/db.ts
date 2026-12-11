import dns from "node:dns";
import mongoose from "mongoose";
import { attachDatabasePool } from "@vercel/functions";

// El DNS del router/ISP local a veces rechaza las consultas SRV/TXT que
// necesita "mongodb+srv://" para resolver el clúster de Atlas. Forzamos un
// resolutor público conocido para esas consultas.
dns.setServers(["8.8.8.8", "1.1.1.1"]);

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

// Reutiliza la conexión entre hot-reloads / invocaciones de API routes.
const globalForMongoose = globalThis as unknown as { mongooseCache?: MongooseCache };

const cache: MongooseCache = globalForMongoose.mongooseCache ?? { conn: null, promise: null };
globalForMongoose.mongooseCache = cache;

export async function connectDB() {
  if (cache.conn) return cache.conn;
  if (!cache.promise) {
    const MONGODB_URI = process.env.MONGODB_URI;
    if (!MONGODB_URI) {
      throw new Error("Falta la variable de entorno MONGODB_URI");
    }
    // Si la conexión falla, se limpia la promesa cacheada para que la
    // siguiente llamada reintente en vez de quedar repitiendo el mismo error.
    // El clúster gratuito de Atlas admite 500 conexiones en total. En Vercel
    // cada instancia tiene su propio grupo, y Mongoose por defecto deja abrir
    // hasta 100 por instancia: tras varios despliegues seguidos se llenó el
    // límite y Atlas empezó a rechazar todo (ni el login entraba). Se limita el
    // grupo, se cierran las conexiones ociosas y se le avisa a Vercel del grupo
    // para que lo suelte antes de congelar la instancia.
    cache.promise = mongoose
      .connect(MONGODB_URI, {
        maxPoolSize: 5,
        minPoolSize: 0,
        maxIdleTimeMS: 10_000,
        serverSelectionTimeoutMS: 10_000,
      })
      .then((m) => {
        if (process.env.VERCEL) attachDatabasePool(m.connection.getClient());
        return m;
      })
      .catch((err) => {
        cache.promise = null;
        throw err;
      });
  }
  cache.conn = await cache.promise;
  return cache.conn;
}
