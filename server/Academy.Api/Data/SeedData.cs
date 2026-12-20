using System.Text.Json;
using Academy.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Data;

public static class SeedData
{
    public static async Task EnsureSeededAsync(AcademyDbContext db, IConfiguration config)
    {
        if (await db.Users.AnyAsync()) return;

        var hasher = new PasswordHasher<AcademyUser>();

        var admin = new AcademyUser
        {
            Email = "admin@network-academy.local",
            DisplayName = "Academy Admin",
            Role = "admin"
        };
        admin.PasswordHash = hasher.HashPassword(admin, config["ACADEMY_SEED_ADMIN_PASSWORD"] ?? "AdminDemo123!");

        var instructor = new AcademyUser
        {
            Email = "instructor@network-academy.local",
            DisplayName = "CCNA Instructor",
            Role = "instructor"
        };
        instructor.PasswordHash = hasher.HashPassword(instructor, "InstructorDemo123!");

        var learner = new AcademyUser
        {
            Email = "learner@network-academy.local",
            DisplayName = "Hoc Vien CCNA",
            Role = "learner"
        };
        learner.PasswordHash = hasher.HashPassword(learner, "LearnerDemo123!");

        db.Users.AddRange(admin, instructor, learner);

        var cert = new Certification
        {
            Code = "CCNA-200-301",
            Name = "CCNA Practice Track (Independent Curriculum)",
            Description = "Original educational curriculum aligned to configurable CCNA 200-301 domains."
        };
        var bp = new BlueprintVersion
        {
            CertificationId = cert.Id,
            VersionCode = "200-301-v2.0",
            Title = "CCNA 200-301 v2.0 Blueprint",
            IsActive = true,
            Domains =
            [
                new BlueprintDomain { DomainCode = "1.0", Name = "Network Infrastructure & Connectivity", WeightPercent = 20 },
                new BlueprintDomain { DomainCode = "2.0", Name = "Switching & Network Access", WeightPercent = 20 },
                new BlueprintDomain { DomainCode = "3.0", Name = "IP Routing", WeightPercent = 25 },
                new BlueprintDomain { DomainCode = "4.0", Name = "Network Services & Security", WeightPercent = 25 },
                new BlueprintDomain { DomainCode = "5.0", Name = "Automation & Operations", WeightPercent = 10 },
            ]
        };
        cert.Blueprints.Add(bp);
        db.Certifications.Add(cert);

        var course = new Course
        {
            BlueprintVersionId = bp.Id,
            TitleVi = "Thực hành Mạng CCNA & Data Center Rack 3D",
            TitleEn = "Hands-on CCNA Networking & 3D Data Center Studio",
            Status = "published",
            Lessons =
            [
                new Lesson
                {
                    Slug = "physical-rack-patch-panel",
                    DomainCode = "1.0",
                    TitleVi = "Tủ Rack 19-inch, Patch Panel thụ động & Đấu cáp đồng",
                    TitleEn = "19-inch Racks, Passive Patch Panels & Copper Cabling",
                    ContentMarkdownVi = "Chuẩn 19-inch (482.6mm), 1U = 44.45mm. Patch panel nối 1-1 front/rear hoàn toàn thụ động.",
                    ContentMarkdownEn = "Standard 19-inch (482.6mm) rack rails, 1U = 44.45mm. Patch panels passively map front to rear 1-to-1.",
                    LinkedLabId = "rack-vlan-vertical-slice",
                    RightsStatus = "original-academy",
                    Status = "published"
                },
                new Lesson
                {
                    Slug = "vlan-trunk-roas",
                    DomainCode = "2.0",
                    TitleVi = "VLAN, Trunk 802.1Q và Router-on-a-Stick",
                    TitleEn = "VLANs, 802.1Q Trunks & Router-on-a-Stick",
                    ContentMarkdownVi = "Phân tách broadcast domain với VLAN 10/20 và định tuyến liên VLAN bằng sub-interface dot1Q.",
                    ContentMarkdownEn = "Separate broadcast domains with VLAN 10/20 and route inter-VLAN traffic via 802.1Q sub-interfaces.",
                    LinkedLabId = "router-on-a-stick",
                    RightsStatus = "original-academy",
                    Status = "published"
                }
            ]
        };
        db.Courses.Add(course);

        var seedQuestions = new[]
        {
            new Question
            {
                ExternalId = "seed-vlan-001",
                StemFingerprint = "hai pc cung subnet ipv4 nhung thuoc hai vlan khac nhau",
                Type = "single-choice",
                Language = "vi",
                DomainTag = "2.0",
                Difficulty = "beginner",
                Stem = "Hai PC cùng subnet IPv4 nhưng thuộc hai VLAN khác nhau, không có router định tuyến giữa chúng. Điều gì xảy ra khi PC1 ping PC2?",
                ChoicesJson = JsonSerializer.Serialize(new[]
                {
                    new ChoiceDto("a", "Ping thành công vì cùng subnet."),
                    new ChoiceDto("b", "Ping thất bại vì hai VLAN là hai broadcast domain tách biệt."),
                    new ChoiceDto("c", "Switch tự động bật OSPF giữa hai VLAN."),
                    new ChoiceDto("d", "PC2 tự chuyển VLAN."),
                }),
                CorrectChoiceIdsJson = JsonSerializer.Serialize(new[] { "b" }),
                Explanation = "VLAN phân tách miền broadcast ở Layer 2; cần thiết bị định tuyến Layer 3 (Router/L3 Switch) để liên lạc giữa các VLAN.",
                RightsStatus = "original-academy",
                Status = "published"
            },
            new Question
            {
                ExternalId = "seed-subnet-001",
                StemFingerprint = "mot subnet ipv4 26 thong thuong co bao nhieu dia chi host",
                Type = "single-choice",
                Language = "vi",
                DomainTag = "1.0",
                Difficulty = "beginner",
                Stem = "Một subnet IPv4 /26 có bao nhiêu địa chỉ host khả dụng?",
                ChoicesJson = JsonSerializer.Serialize(new[]
                {
                    new ChoiceDto("a", "30"),
                    new ChoiceDto("b", "62"),
                    new ChoiceDto("c", "64"),
                    new ChoiceDto("d", "126"),
                }),
                CorrectChoiceIdsJson = JsonSerializer.Serialize(new[] { "b" }),
                Explanation = "/26 có 6 bit host: 2^6 - 2 = 62 địa chỉ host khả dụng.",
                RightsStatus = "original-academy",
                Status = "published"
            },
            new Question
            {
                ExternalId = "seed-rack-001",
                StemFingerprint = "patch panel thu dong co tao hop layer 2 hay dia chi mac khong",
                Type = "single-choice",
                Language = "vi",
                DomainTag = "1.0",
                Difficulty = "beginner",
                Stem = "Trong tủ Rack Data Center, một Patch Panel Cat6 thụ động có tạo thêm hop Layer 2 hay địa chỉ MAC mới không?",
                ChoicesJson = JsonSerializer.Serialize(new[]
                {
                    new ChoiceDto("a", "Có, nó hoạt động như một switch không quản lý."),
                    new ChoiceDto("b", "Không, nó chỉ đấu nối cơ-điện 1-1 giữa cổng front và rear."),
                    new ChoiceDto("c", "Có, nó tự chạy STP để chặn vòng lặp."),
                    new ChoiceDto("d", "Chỉ tạo hop khi cắm cáp crossover."),
                }),
                CorrectChoiceIdsJson = JsonSerializer.Serialize(new[] { "b" }),
                Explanation = "Patch panel thụ động chỉ nối thông dây đồng 1-1 giữa front và rear; không có CPU, MAC hay STP.",
                RightsStatus = "original-academy",
                Status = "published"
            },
            new Question
            {
                ExternalId = "seed-ospf-001",
                StemFingerprint = "tham so nao phai khop de hai router hinh thanh ospf adjacency",
                Type = "single-choice",
                Language = "vi",
                DomainTag = "3.0",
                Difficulty = "intermediate",
                Stem = "Tham số nào bắt buộc phải KHỚP giữa hai router trên cùng liên kết để thiết lập OSPF adjacency?",
                ChoicesJson = JsonSerializer.Serialize(new[]
                {
                    new ChoiceDto("a", "OSPF Process ID"),
                    new ChoiceDto("b", "OSPF Router ID"),
                    new ChoiceDto("c", "OSPF Area ID và Hello/Dead timers"),
                    new ChoiceDto("d", "Hostname"),
                }),
                CorrectChoiceIdsJson = JsonSerializer.Serialize(new[] { "c" }),
                Explanation = "Area ID và Hello/Dead timers phải khớp nhau; Router ID bắt buộc khác nhau và Process ID chỉ có ý nghĩa cục bộ.",
                RightsStatus = "original-academy",
                Status = "published"
            },
            new Question
            {
                ExternalId = "seed-sec-001",
                StemFingerprint = "cong nao tren switch bat dhcp snooping phai danh dau trust",
                Type = "single-choice",
                Language = "vi",
                DomainTag = "4.0",
                Difficulty = "intermediate",
                Stem = "Khi bật DHCP Snooping cho VLAN 10 trên Switch, cổng nào cần cấu hình `ip dhcp snooping trust`?",
                ChoicesJson = JsonSerializer.Serialize(new[]
                {
                    new ChoiceDto("a", "Cổng nối trực tiếp máy trạm người dùng"),
                    new ChoiceDto("b", "Cổng uplink hướng tới DHCP Server hợp lệ"),
                    new ChoiceDto("c", "Tất cả cổng access trên switch"),
                    new ChoiceDto("d", "Cổng Console"),
                }),
                CorrectChoiceIdsJson = JsonSerializer.Serialize(new[] { "b" }),
                Explanation = "Chỉ đánh dấu trust cho cổng hướng tới DHCP Server hợp lệ để chặn Rogue DHCP Server trên cổng người dùng.",
                RightsStatus = "original-academy",
                Status = "published"
            }
        };
        db.Questions.AddRange(seedQuestions);

        // Private server-owned objectives for the canonical Rack 42U Inter-VLAN assessment template
        var rackObjectives = JsonSerializer.Serialize(new object[]
        {
            new { id = "o1", title = "Physical path SW1 -> R1 via PP1", points = 20, check = new { type = "physicalPath", from = new { deviceId = "sw1", portId = "eth0" }, to = new { deviceId = "r1", portId = "eth0" }, via = new[] { "pp1" }, expectConnected = true } },
            new { id = "o2", title = "Access VLAN 10 & 20", points = 20, check = new { type = "accessVlans", ports = new object[] { new { port = new { deviceId = "sw1", portId = "eth1" }, vlan = 10 }, new { port = new { deviceId = "sw1", portId = "eth2" }, vlan = 20 } } } },
            new { id = "o3", title = "Trunk 802.1Q on SW1 uplink", points = 20, check = new { type = "trunk", port = new { deviceId = "sw1", portId = "eth0" }, allowedVlans = new[] { 10, 20 } } },
            new { id = "o4", title = "Router-on-a-Stick on R1", points = 20, check = new { type = "routerOnAStick", deviceId = "r1", portId = "eth0", vlans = new[] { 10, 20 } } },
            new { id = "o5", title = "Reachability PC1 -> PC2", points = 20, check = new { type = "reachability", from = "pc1", toIpv4 = "192.168.20.20", expectReachable = true } },
        });

        db.LabTemplates.Add(new LabTemplate
        {
            Slug = "rack-vlan-vertical-slice",
            Title = "Rack 42U: Đấu nối Patch Panel & Inter-VLAN Routing",
            DomainCode = "2.0",
            Version = 1,
            SnapshotJson = "{}",
            ObjectivesJson = rackObjectives,
            RightsStatus = "original-academy",
            Status = "published",
            CreatedByUserId = instructor.Id
        });

        db.AuditEvents.Add(new AuditEvent
        {
            ActorEmail = "system@network-academy.local",
            Action = "SYSTEM_SEED",
            EntityType = "Database",
            EntityId = "v1",
            Summary = "Initialized original CCNA curriculum, question bank, and Rack 42U assessment template."
        });

        await db.SaveChangesAsync();
    }
}
