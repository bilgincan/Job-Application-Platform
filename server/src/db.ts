import mongoose from 'mongoose';
import { config } from './config.ts';

export async function connectDB(): Promise<void> {
  await mongoose.connect(config.mongoUri);
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}
