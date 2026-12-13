#ifndef CAN_ENGINE_H
#define CAN_ENGINE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

char *can_engine_analyze_markdown(const char *md_utf8);
char *can_engine_export_docx(const char *md_utf8, const char *assets_root, const char *out_docx);
char *can_engine_import_docx(const char *docx_path, const char *out_project_dir);
void can_engine_free_string(char *ptr);

typedef struct CanContentWorkspace CanContentWorkspace;
/* Request/response JSON is UTF-8. Responses and open errors use can_engine_free_string. */
char *can_content_slide_plan(const uint8_t *bytes, size_t length);
char *can_content_markup(const uint8_t *bytes, size_t length);
CanContentWorkspace *can_content_workspace_open(const char *path, char **error_out);
void can_content_workspace_close(CanContentWorkspace *workspace);
char *can_content_workspace_request(const CanContentWorkspace *workspace, const uint8_t *bytes, size_t length);
char *can_content_path_request(const uint8_t *bytes, size_t length);

#ifdef __cplusplus
}
#endif

#endif
