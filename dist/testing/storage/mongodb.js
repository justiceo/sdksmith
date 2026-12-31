import { importDriver, temporaryName, withDatabase } from "./database.js";
export async function openMongodb(url, storage) {
    const { MongoClient, ObjectId, BSON } = await importDriver("mongodb", "mongodb", () => import("mongodb"));
    const name = temporaryName(storage);
    const ownUrl = keepingLogin(url, withDatabase(url, name));
    // biome-ignore lint/style/useNamingConvention: the driver's name
    const client = new MongoClient(ownUrl, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    const database = client.db(name);
    return {
        url: ownUrl,
        // biome-ignore lint/style/useNamingConvention: environment variables are upper case
        variables: { MONGODB_URI: ownUrl },
        newId: () => new ObjectId().toHexString(),
        load: (insertAll) => insertAll(async (table, row) => {
            await database.collection(table.name).insertOne(BSON.EJSON.deserialize(row));
        }),
        read: async () => {
            const collections = await database.listCollections({ type: "collection" }).toArray();
            const names = collections.map((collection) => collection.name).filter((item) => !item.startsWith("system."));
            return Promise.all(names.sort().map(async (collection) => {
                const documents = await database.collection(collection).find().toArray();
                return {
                    name: collection,
                    key: ["_id"],
                    integers: [],
                    numbered: [],
                    references: {},
                    rows: documents.map((document) => BSON.EJSON.serialize(document, { relaxed: true })),
                };
            }));
        },
        remove: async () => {
            try {
                await database.dropDatabase();
            }
            finally {
                await client.close();
            }
        },
    };
}
/** The database in a URL is also where its user is looked up, unless `authSource` says otherwise. */
function keepingLogin(url, ownUrl) {
    if (!/^[^/]+:\/\/[^/?]*@/.test(url) || /[?&]authSource=/i.test(url)) {
        return ownUrl;
    }
    const [, source = "admin"] = /^[^/]+:\/\/[^/?]*\/([^?]+)/.exec(url) ?? [];
    return `${ownUrl}${ownUrl.includes("?") ? "&" : "?"}authSource=${source}`;
}
