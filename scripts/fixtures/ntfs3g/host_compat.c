/* Test tools have fixed numeric owner 0 and no host account mapping. */
#include <stddef.h>
unsigned int getuid(void){return 0;} unsigned int getgid(void){return 0;}
void *getpwuid(unsigned int id){return NULL;} void *getpwnam(const char*n){return NULL;}
void *getgrgid(unsigned int id){return NULL;} void *getgrnam(const char*n){return NULL;}
