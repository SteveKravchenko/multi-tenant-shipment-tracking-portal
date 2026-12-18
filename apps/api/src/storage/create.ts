import { type Config } from '../config';
import {
  LocalObjectStore,
  MemoryObjectStore,
  type ObjectStore,
  S3ObjectStore,
} from './object-store';

export function createObjectStore(config: Config): ObjectStore {
  switch (config.storage.driver) {
    case 's3':
      return new S3ObjectStore(config.storage.bucket!, config.storage.region);
    case 'memory':
      return new MemoryObjectStore();
    default:
      return new LocalObjectStore(config.storage.localDir);
  }
}
