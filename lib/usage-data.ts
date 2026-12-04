import source from "../data/service-usage.json";
import { prepareUsage } from "./usage";

export const usage = prepareUsage(source);
