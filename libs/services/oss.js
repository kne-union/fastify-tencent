const fp = require('fastify-plugin');
const COS = require('cos-nodejs-sdk-v5');
const stream = require('node:stream');
module.exports = fp(async (fastify, options) => {
  const { services } = fastify.tencent;
  const createClient = () => {
    return new COS({
      SecretId: options.oss.accessKeyId,
      SecretKey: options.oss.accessKeySecret,
      Region: options.oss.region,
      Protocol: options.oss.secure ? 'https:' : 'http:'
    });
  };

  const uploadFile = async ({ file, filename }) => {
    const client = createClient();
    await new Promise((resolve, reject) => {
      client.putObject({
        Bucket: options.oss.bucket, Region: options.oss.region, Key: `${options.oss.baseDir}/${filename}`, Body: file
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      });
    });
  };

  const uploadFileStream = async ({ stream, filename }) => {
    const client = createClient();
    await new Promise((resolve, reject) => {
      client.putObject({
        Bucket: options.oss.bucket, Region: options.oss.region, Key: `${options.oss.baseDir}/${filename}`, Body: stream
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      });
    });
  };

  const downloadFile = async ({ filename }) => {
    const client = createClient();
    const result = await new Promise((resolve, reject) => {
      client.getObject({
        Bucket: options.oss.bucket, Region: options.oss.region, Key: `${options.oss.baseDir}/${filename}`
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      });
    });
    return result.Body;
  };

  const getFileStream = async ({ filename }) => {
    const client = createClient();
    return new Promise((resolve, reject) => {
      // 腾讯云 COS SDK 可以通过设置 Output 参数来实现流式下载
      // 创建一个可读流
      const readableStream = new stream.PassThrough();

      client.getObject({
        Bucket: options.oss.bucket,
        Region: options.oss.region,
        Key: `${options.oss.baseDir}/${filename}`,
        Output: readableStream
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          // 不需要在这里 resolve，因为数据会被写入到 readableStream
        }
      });
      resolve(readableStream);
    });
  };

  const getFileLink = ({ filename, expires }) => {
    const client = createClient();
    return new Promise((resolve, reject) => {
      client.getObjectUrl({
        Bucket: options.oss.bucket,
        Region: options.oss.region,
        Key: `${options.oss.baseDir}/${filename}`,
        Sign: true,
        Expires: expires || 3600
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data.Url);
        }
      });
    });
  };

  const assertFilename = filename => {
    if (typeof filename !== 'string' || !filename.trim()) {
      throw new Error('filename 不能为空');
    }
    return filename;
  };

  const splitBatches = (filenames, size = 1000) => {
    const list = [...new Set(filenames || [])].map(assertFilename);
    const batches = [];
    for (let i = 0; i < list.length; i += size) {
      batches.push(list.slice(i, i + size));
    }
    return batches;
  };

  const failBatch = (batch, err) => batch.map(filename => ({ filename, message: (err && err.message) || String(err) }));

  const toKey = filename => `${options.oss.baseDir}/${filename}`;
  const call = (client, method, params) =>
    new Promise((resolve, reject) => {
      client[method]({ Bucket: options.oss.bucket, Region: options.oss.region, ...params }, (err, data) => (err ? reject(err) : resolve(data)));
    });

  const deleteFile = async ({ filename }) => {
    assertFilename(filename);
    try {
      await call(createClient(), 'deleteObject', { Key: toKey(filename) });
    } catch (err) {
      if (err.code !== 'NoSuchKey') {
        throw err;
      }
    }
  };

  const deleteFiles = async ({ filenames }) => {
    const result = { deleted: [], failed: [] };
    const batches = splitBatches(filenames);
    if (!batches.length) {
      return result;
    }
    const client = createClient();
    for (const batch of batches) {
      try {
        const data = await call(client, 'deleteMultipleObject', { Objects: batch.map(filename => ({ Key: toKey(filename) })) });
        const errors = new Map([].concat(data.Error || []).filter(item => item.Code !== 'NoSuchKey').map(item => [item.Key, item]));
        batch.forEach(filename => {
          const err = errors.get(toKey(filename));
          if (err) {
            result.failed.push({ filename, message: err.Message || err.Code });
          } else {
            result.deleted.push(filename);
          }
        });
      } catch (err) {
        result.failed.push(...failBatch(batch, err));
      }
    }
    return result;
  };

  services.oss = {
    createClient, uploadFile, uploadFileStream, getFileLink, downloadFile, getFileStream, deleteFile, deleteFiles
  };
});
