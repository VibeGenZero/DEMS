const path = require('path');
const { createTempDir } = require('./helpers');
const { defineDocumentStoreContract } = require('./documentStore.contract');
const { createDocumentStore } = require('../db/documentStore');
const { createSqliteStorage } = require('../db/sqliteStorage');

defineDocumentStoreContract('sqlite', async () => {
    const file = path.join(createTempDir('store'), 'store.sqlite');
    const storage = createSqliteStorage(file);
    const reopen = () => createDocumentStore(createSqliteStorage(file));
    return { api: createDocumentStore(storage), storage, reopen };
});
