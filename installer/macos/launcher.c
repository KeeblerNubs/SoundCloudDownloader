#include <errno.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#if defined(__arm64__) || defined(__aarch64__)
static const char *const TARGET_BINARY = "SoundCloudDownloader-arm64";
#elif defined(__x86_64__)
static const char *const TARGET_BINARY = "SoundCloudDownloader-x64";
#else
#error "Unsupported macOS architecture"
#endif

static char *get_executable_path(void)
{
    uint32_t size = PATH_MAX;
    char *buf = malloc(size);
    if (!buf)
        return NULL;

    if (_NSGetExecutablePath(buf, &size) != 0)
    {
        char *grown = realloc(buf, size);
        if (!grown)
        {
            free(buf);
            return NULL;
        }
        buf = grown;
        if (_NSGetExecutablePath(buf, &size) != 0)
        {
            free(buf);
            return NULL;
        }
    }

    char *resolved = realpath(buf, NULL);
    if (resolved)
    {
        free(buf);
        return resolved;
    }

    return buf;
}

int main(int argc, char *argv[])
{
    char *self_path = get_executable_path();
    if (!self_path)
    {
        fprintf(stderr, "Failed to resolve launcher path.\n");
        return 127;
    }

    char *last_slash = strrchr(self_path, '/');
    if (!last_slash)
    {
        fprintf(stderr, "Unexpected launcher path: %s\n", self_path);
        free(self_path);
        return 127;
    }

    size_t dir_len = (size_t)(last_slash - self_path);
    size_t target_len = dir_len + 1 + strlen(TARGET_BINARY) + 1;
    char *target_path = malloc(target_len);
    if (!target_path)
    {
        fprintf(stderr, "Out of memory.\n");
        free(self_path);
        return 127;
    }

    memcpy(target_path, self_path, dir_len);
    target_path[dir_len] = '/';
    strcpy(target_path + dir_len + 1, TARGET_BINARY);
    free(self_path);

    char **exec_argv = calloc((size_t)argc + 1, sizeof(char *));
    if (!exec_argv)
    {
        fprintf(stderr, "Out of memory.\n");
        free(target_path);
        return 127;
    }

    exec_argv[0] = target_path;
    for (int i = 1; i < argc; i++)
        exec_argv[i] = argv[i];
    exec_argv[argc] = NULL;

    execv(target_path, exec_argv);

    fprintf(stderr, "Failed to launch %s: %s\n", target_path, strerror(errno));
    free(exec_argv);
    free(target_path);
    return 127;
}
