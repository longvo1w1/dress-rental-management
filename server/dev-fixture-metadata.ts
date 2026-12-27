import type { Db, Document } from 'mongodb';

export function devFixtureValidator(db: Db, validator: Document): Document {
  const schema = validator.$jsonSchema;
  if (
    process.env.NODE_ENV === 'production' ||
    !/(?:^|[_-])dev(?:elopment)?(?:$|[_-])/i.test(db.databaseName) ||
    !schema ||
    schema.additionalProperties !== false
  )
    return validator;
  return {
    ...validator,
    $jsonSchema: {
      ...schema,
      properties: {
        ...schema.properties,
        seedRunId: { bsonType: 'string' },
        tags: schema.properties?.tags ?? {
          bsonType: 'array',
          uniqueItems: true,
          items: { bsonType: 'string' },
        },
      },
    },
  };
}

/** Preserve strict validation while allowing cleanup ownership tags in DEV only. */
export async function enableDevFixtureMetadata(db: Db) {
  if (
    process.env.NODE_ENV === 'production' ||
    !/(?:^|[_-])dev(?:elopment)?(?:$|[_-])/i.test(db.databaseName)
  )
    return;
  for (const collection of await db.listCollections().toArray()) {
    if (!('options' in collection)) continue;
    const validator = collection.options?.validator;
    const schema = validator?.$jsonSchema;
    if (!schema || schema.additionalProperties !== false) continue;
    await db.command({
      collMod: collection.name,
      validator: devFixtureValidator(db, validator),
    });
  }
}
