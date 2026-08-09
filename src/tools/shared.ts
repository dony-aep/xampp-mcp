import { type MysqlConnectionOptions } from "../runtime/mysqlClient.js";
import { getOptionalNumber, getOptionalString } from "../runtime/validators.js";

export function mysqlConnectionFromArgs(args: Record<string, unknown>): MysqlConnectionOptions {
  return {
    host: getOptionalString(args.host, "host"),
    port: getOptionalNumber(args.port, "port"),
    user: getOptionalString(args.user, "user"),
    password: getOptionalString(args.password, "password"),
  };
}
