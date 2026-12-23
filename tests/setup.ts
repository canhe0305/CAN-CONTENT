import { beforeEach } from "vitest";
import { speak } from "../src/shared/language";

speak("zh");
beforeEach(() => speak("zh"));
