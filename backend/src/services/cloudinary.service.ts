import { v2 as cloudinary } from 'cloudinary';
import { config } from '../config/env.js';

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    config.cloudinaryCloudName
    && config.cloudinaryApiKey
    && config.cloudinaryApiSecret,
  );
}

export function uploadMediaToCloudinary(file: Express.Multer.File): Promise<{
  url: string;
  type: 'image' | 'video';
}> {
  if (!isCloudinaryConfigured()) {
    throw new Error('CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET must be configured.');
  }

  const type = file.mimetype.startsWith('video/') ? 'video' : 'image';
  cloudinary.config({
    cloud_name: config.cloudinaryCloudName,
    api_key: config.cloudinaryApiKey,
    api_secret: config.cloudinaryApiSecret,
    secure: true,
  });

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'luckydraw/prizes',
        resource_type: type,
      },
      (error, result) => {
        if (error) {
          reject(error);
          return;
        }
        if (!result?.secure_url) {
          reject(new Error('Cloudinary did not return a secure URL.'));
          return;
        }
        resolve({ url: result.secure_url, type });
      },
    );
    stream.end(file.buffer);
  });
}
