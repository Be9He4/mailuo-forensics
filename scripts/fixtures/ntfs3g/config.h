#define HAVE_ATEXIT 1
#define HAVE_ERRNO_H 1
#define HAVE_FCNTL_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_LIMITS_H 1
#define HAVE_LOCALE_H 1
#define HAVE_LONG_DOUBLE 1
#define HAVE_MALLOC 1
#define HAVE_MBRTOWC 1
#define HAVE_MBSINIT 1
#define HAVE_MEMMOVE 1
#define HAVE_MEMORY_H 1
#define HAVE_MEMSET 1
#define HAVE_REALLOC 1
#define HAVE_REGCOMP 1
#define HAVE_SETLOCALE 1
#define HAVE_STAT_EMPTY_STRING_BUG 1
#define HAVE_STDARG_H 1
#define HAVE_STDBOOL_H 1
#define HAVE_STDDEF_H 1
#define HAVE_STDINT_H 1
#define HAVE_STDIO_H 1
#define HAVE_STDLIB_H 1
#define HAVE_STRCASECMP 1
#define HAVE_STRCHR 1
#define HAVE_STRDUP 1
#define HAVE_STRERROR 1
#define HAVE_STRFTIME 1
#define HAVE_STRINGS_H 1
#define HAVE_STRING_H 1
#define HAVE_STRTOL 1
#define HAVE_STRTOUL 1
#define HAVE_STRUCT_STAT_ST_RDEV 1
#define HAVE_SYS_PARAM_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_TIME_H 1
#define HAVE_UNISTD_H 1
#define HAVE_UTIME 1
#define HAVE_UTIME_H 1
#define HAVE_UTIME_NULL 1
#define HAVE_VPRINTF 1
#define HAVE_WCHAR_H 1
#define HAVE__BOOL 1
#define LSTAT_FOLLOWS_SLASHED_SYMLINK 1
#define PACKAGE "ntfsprogs"
#define PACKAGE_BUGREPORT "linux-ntfs-dev@lists.sourceforge.net"
#define PACKAGE_NAME "ntfsprogs"
#define PACKAGE_STRING "ntfsprogs 2022.10.3"
#define PACKAGE_TARNAME "ntfsprogs"
#define PACKAGE_VERSION "2022.10.3"
#define STDC_HEADERS 1
#define VERSION "2022.10.3"
#ifndef _GNU_SOURCE
# define _GNU_SOURCE 1
#endif
#define __LITTLE_ENDIAN 1234
#define __BIG_ENDIAN 4321
#define __BYTE_ORDER __LITTLE_ENDIAN
#ifndef S_ISBLK
#define S_ISBLK(x) 0
#endif
#define HAVE_GETOPT_H 1
#define NTFS_DEFAULT_CACHE_SIZE 0
#define ENABLE_LIBNTFS_3G 1
#define FUSE_USE_VERSION 26
#ifndef NTFS_TEST_TYPES
#define NTFS_TEST_TYPES
typedef unsigned int uid_t;
typedef unsigned int gid_t;
#endif
#define __timespec_defined 1
#define S_IFLNK 0120000
#define S_IFSOCK 0140000
#define S_ISVTX 01000
#define S_ISGID 02000
#define S_ISUID 04000
#define HAVE_DAEMON 1
#define S_ISLNK(x) (((x)&0170000)==0120000)
#define major(x) (((x)>>8)&0xfff)
#define minor(x) ((x)&0xff)
#define makedev(x,y) (((x)<<8)|(y))
